import { describe, expect, it } from "vitest";
import {
  bottomCutoff,
  simulateBand,
  type BandPolicy,
  type PanelDate,
} from "./band-policy.js";

/**
 * Fixture geometry (n = 20 per date):
 *   - 6 permanent cellar names: composites [1, 2, 3, 4, 10, 10]
 *   - 13 permanent safe names:  composites [50..62]
 *   - X — the name under test — moves between three zones:
 *       30  → safely above the enter line
 *       7   → inside the band (above exit, at/below enter)
 *       3.5 → at/below the exit line
 *
 * With exit = 0.20 (cutoff = 4th-smallest) and enter = 0.30 (cutoff =
 * 6th-smallest), the fixed names never change zone regardless of where
 * X sits — so every membership event in these tests belongs to X.
 */
const CELLAR = [1, 2, 3, 4, 10, 10];
const SAFE = Array.from({ length: 13 }, (_, i) => 50 + i);

function panelDate(date: string, xComposite: number | null): PanelDate {
  const eligible = [
    ...CELLAR.map((c, i) => ({ symbol: `B${i}`, composite: c })),
    ...SAFE.map((c, i) => ({ symbol: `S${i}`, composite: c })),
  ];
  if (xComposite !== null) eligible.push({ symbol: "X", composite: xComposite });
  return { date, eligible };
}

const BAND_20_30: BandPolicy = { name: "band-20-30", exitPct: 0.2, enterPct: 0.3 };
const LINE_25: BandPolicy = { name: "line-25", exitPct: 0.25, enterPct: 0.25 };

function xEvents(result: ReturnType<typeof simulateBand>) {
  return result.events.filter((e) => e.symbol === "X");
}

describe("bottomCutoff", () => {
  it("mirrors bucketRows: cutoff = value at ceil(n*pct)-1 over ascending composites", () => {
    const asc = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    // ceil(10*0.10)-1 = 0 → cutoff is the smallest value.
    expect(bottomCutoff(asc, 0.1)).toBe(1);
    // ceil(10*0.25)-1 = 2 → third smallest.
    expect(bottomCutoff(asc, 0.25)).toBe(3);
  });

  it("returns -Infinity for pct <= 0 or an empty cohort", () => {
    expect(bottomCutoff([1, 2, 3], 0)).toBe(-Infinity);
    expect(bottomCutoff([], 0.1)).toBe(-Infinity);
  });
});

describe("simulateBand — initialization", () => {
  it("starts a name held only when it is above the enter line (buy only above 30%)", () => {
    const result = simulateBand([panelDate("2026-01-01", 30)], BAND_20_30);
    const held = result.heldByDate.get("2026-01-01")!;
    expect(held.has("X")).toBe(true);
    expect(held.has("S0")).toBe(true);
    // Cellar names (including the two at composite 10, tied at the
    // enter cutoff — production tie semantics: ≤ cutoff is out).
    expect(held.has("B0")).toBe(false);
    expect(held.has("B4")).toBe(false);
    expect(xEvents(result)[0]!.kind).toBe("universe-enter-held");
  });

  it("starts a name excluded when it is inside the band at first sight", () => {
    const result = simulateBand([panelDate("2026-01-01", 7)], BAND_20_30);
    expect(result.heldByDate.get("2026-01-01")!.has("X")).toBe(false);
    expect(xEvents(result)[0]!.kind).toBe("universe-enter-excluded");
  });
});

describe("simulateBand — hysteresis", () => {
  it("holds a name that wobbles inside the band: zero policy trades", () => {
    const panel = [
      panelDate("2026-01-01", 30),
      panelDate("2026-01-08", 7),
      panelDate("2026-01-15", 7),
      panelDate("2026-01-22", 30),
      panelDate("2026-01-29", 7),
    ];
    const result = simulateBand(panel, BAND_20_30);
    expect(result.policySells).toBe(0);
    expect(result.policyBuys).toBe(0);
    for (const d of panel) {
      expect(result.heldByDate.get(d.date)!.has("X")).toBe(true);
    }
  });

  it("flip-flops under a single line on the same series", () => {
    const panel = [
      panelDate("2026-01-01", 30),
      panelDate("2026-01-08", 7),
      panelDate("2026-01-15", 30),
      panelDate("2026-01-22", 7),
      panelDate("2026-01-29", 30),
    ];
    const line = simulateBand(panel, LINE_25);
    const band = simulateBand(panel, BAND_20_30);
    // Single line: X sells at 7 (≤ cutoff) and re-buys at 30, twice each way.
    const lineXTrades = xEvents(line).filter((e) =>
      e.kind === "policy-sell" || e.kind === "policy-buy",
    );
    expect(lineXTrades.length).toBe(4);
    // Band: X never leaves the portfolio.
    const bandXTrades = xEvents(band).filter((e) =>
      e.kind === "policy-sell" || e.kind === "policy-buy",
    );
    expect(bandXTrades.length).toBe(0);
  });

  it("sells through the exit line, stays out inside the band, re-buys only above enter", () => {
    const panel = [
      panelDate("2026-01-01", 30), // init: held
      panelDate("2026-01-08", 3.5), // ≤ exit cutoff → policy-sell
      panelDate("2026-01-15", 7), // in band → stays out
      panelDate("2026-01-22", 30), // above enter → policy-buy
    ];
    const result = simulateBand(panel, BAND_20_30);
    const trades = xEvents(result).filter((e) => e.kind !== "universe-enter-held");
    expect(trades.map((e) => `${e.date}:${e.kind}`)).toEqual([
      "2026-01-08:policy-sell",
      "2026-01-22:policy-buy",
    ]);
    expect(result.heldByDate.get("2026-01-15")!.has("X")).toBe(false);
    expect(result.policySells).toBe(1);
    expect(result.policyBuys).toBe(1);
    expect(result.reentries).toBe(1);
  });
});

describe("simulateBand — universe membership", () => {
  it("treats disappearance/reappearance as universe events, not policy churn", () => {
    const panel = [
      panelDate("2026-01-01", 30),
      panelDate("2026-01-08", null), // X drops out of the eligible set
      panelDate("2026-01-15", 30), // X returns above the enter line
    ];
    const result = simulateBand(panel, BAND_20_30);
    expect(xEvents(result).map((e) => e.kind)).toEqual([
      "universe-enter-held",
      "universe-exit",
      "universe-enter-held",
    ]);
    expect(result.policySells).toBe(0);
    expect(result.policyBuys).toBe(0);
  });

  it("a new name joining below the enter line starts excluded", () => {
    const panel = [
      panelDate("2026-01-01", null),
      panelDate("2026-01-08", 7),
    ];
    const result = simulateBand(panel, BAND_20_30);
    expect(xEvents(result).map((e) => e.kind)).toEqual(["universe-enter-excluded"]);
    expect(result.heldByDate.get("2026-01-08")!.has("X")).toBe(false);
  });

  it("fixed cellar and safe names never produce policy trades under the band", () => {
    // Under a single line this is NOT true: X's movement shifts the
    // cutoff between 7 and 10, flipping the composite-10 cellar names
    // in and out — the relative-cutoff neighbor-flipping this whole
    // experiment measures. The band's enter cutoff stays at 10 in all
    // three scenarios, so the fixed names are stable.
    const panel = [
      panelDate("2026-01-01", 30),
      panelDate("2026-01-08", 7),
      panelDate("2026-01-15", 3.5),
      panelDate("2026-01-22", 30),
    ];
    const result = simulateBand(panel, BAND_20_30);
    const nonX = result.events.filter(
      (e) => e.symbol !== "X" && (e.kind === "policy-sell" || e.kind === "policy-buy"),
    );
    expect(nonX).toEqual([]);
  });
});

describe("simulateBand — summary metrics", () => {
  it("computes the average excluded share of the eligible cohort", () => {
    // One date, n=20, X at 30 → held = X + 13 safe = 14, excluded 6 → 0.3.
    const result = simulateBand([panelDate("2026-01-01", 30)], BAND_20_30);
    expect(result.avgExcludedShare).toBeCloseTo(6 / 20, 10);
  });
});
