import { describe, expect, it } from "vitest";
import {
  bottomCutoff,
  simulateBand,
  simulateTopN,
  type BandPolicy,
  type PanelDate,
  type TopNPolicy,
  type TopNSimResult,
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

// ─── Top-N (rank-band) policies ──────────────────────────────────────────

/**
 * Rank fixture: 19 fixed names F01..F19 at composites 190, 185, …, 100
 * (5 apart), so the test symbol X lands at an exact rank:
 *   192 → rank 1, 158 → rank 8, 148 → rank 10, 143 → rank 11,
 *   133 → rank 13, 98 → rank 20.
 */
const TOPN_FIXED = Array.from({ length: 19 }, (_, i) => ({
  symbol: `F${String(i + 1).padStart(2, "0")}`,
  composite: 190 - 5 * i,
}));

function topnDate(date: string, xComposite: number | null): PanelDate {
  const eligible = [...TOPN_FIXED];
  if (xComposite !== null) eligible.push({ symbol: "X", composite: xComposite });
  return { date, eligible };
}

const TOP_8_12: TopNPolicy = { name: "top10-8-12", enterRank: 8, exitRank: 12 };
const TOP_LINE_10: TopNPolicy = { name: "top10-line", enterRank: 10, exitRank: 10 };

function xTrades(result: TopNSimResult) {
  return result.events.filter(
    (e) => e.symbol === "X" && (e.kind === "policy-sell" || e.kind === "policy-buy"),
  );
}

describe("simulateTopN — validation and ranking", () => {
  it("rejects exitRank < enterRank", () => {
    expect(() =>
      simulateTopN([], { name: "bad", enterRank: 12, exitRank: 8 }),
    ).toThrow(/exitRank/);
  });

  it("breaks composite ties by symbol so ranks are deterministic", () => {
    // X ties F08 at 155; the tie-break puts F08 (alphabetically first)
    // at rank 8 and X at rank 9 — with enterRank 8, F08 is in, X out.
    const result = simulateTopN([topnDate("2026-01-01", 155)], TOP_8_12);
    const held = result.heldByDate.get("2026-01-01")!;
    expect(held.has("F08")).toBe(true);
    expect(held.has("X")).toBe(false);
  });
});

describe("simulateTopN — initialization", () => {
  it("starts with exactly the top enterRank names", () => {
    const result = simulateTopN([topnDate("2026-01-01", 192)], TOP_8_12);
    const held = result.heldByDate.get("2026-01-01")!;
    expect(held.size).toBe(8);
    expect(held.has("X")).toBe(true); // rank 1
    expect(held.has("F07")).toBe(true); // rank 8
    expect(held.has("F08")).toBe(false); // rank 9
    expect(result.avgHeldCount).toBe(8);
    expect(result.minHeldCount).toBe(8);
    expect(result.maxHeldCount).toBe(8);
    expect(result.avgHeldRank).toBeCloseTo(4.5, 10); // mean of 1..8
  });

  it("starts a name outside enterRank excluded even when inside exitRank", () => {
    const result = simulateTopN([topnDate("2026-01-01", 143)], TOP_8_12); // X rank 11
    expect(result.heldByDate.get("2026-01-01")!.has("X")).toBe(false);
    expect(result.events.find((e) => e.symbol === "X")!.kind).toBe(
      "universe-enter-excluded",
    );
  });
});

describe("simulateTopN — rank hysteresis", () => {
  it("keeps a held name sagging into the band; its vacated top-8 slot goes to the neighbor", () => {
    const panel = [
      topnDate("2026-01-01", 192), // X rank 1 → held
      topnDate("2026-01-08", 143), // X rank 11 (≤ exit 12) → stays held; F08 rises to rank 8 → bought
      topnDate("2026-01-15", 158), // X rank 8 → still held; F08 rank 9 (≤ exit) → stays held
      topnDate("2026-01-22", 143), // X rank 11 again → still held
    ];
    const result = simulateTopN(panel, TOP_8_12);
    expect(xTrades(result)).toEqual([]);
    for (const d of panel) {
      expect(result.heldByDate.get(d.date)!.has("X")).toBe(true);
    }
    // The only policy trade anywhere is F08's buy when X vacated the top 8.
    const all = result.events.filter(
      (e) => e.kind === "policy-sell" || e.kind === "policy-buy",
    );
    expect(all).toEqual([
      { date: "2026-01-08", symbol: "F08", kind: "policy-buy" },
    ]);
    expect(result.maxHeldCount).toBe(9); // X + F08 both held once the slot turned over
  });

  it("sells past exitRank, stays out inside the band, re-buys only at enterRank", () => {
    const panel = [
      topnDate("2026-01-01", 192), // held
      topnDate("2026-01-08", 133), // rank 13 > 12 → sell
      topnDate("2026-01-15", 143), // rank 11 — in band → stays out
      topnDate("2026-01-22", 158), // rank 8 → buy
    ];
    const result = simulateTopN(panel, TOP_8_12);
    expect(xTrades(result).map((e) => `${e.date}:${e.kind}`)).toEqual([
      "2026-01-08:policy-sell",
      "2026-01-22:policy-buy",
    ]);
    expect(result.heldByDate.get("2026-01-15")!.has("X")).toBe(false);
    expect(result.reentries).toBe(1);
  });

  it("a single line flip-flops on a rank-10/11 wobble the band never trades", () => {
    const panel = [
      topnDate("2026-01-01", 148), // X rank 10, F10 rank 11
      topnDate("2026-01-08", 143), // X rank 11, F10 rank 10
      topnDate("2026-01-15", 148),
      topnDate("2026-01-22", 143),
    ];
    const line = simulateTopN(panel, TOP_LINE_10);
    // Rank churn is zero-sum: every X move across the line also drags
    // its neighbor F10 across it — 3 X trades + 3 F10 trades.
    expect(xTrades(line).length).toBe(3);
    expect(line.policySells + line.policyBuys).toBe(6);
    const band = simulateTopN(panel, TOP_8_12);
    // Under the band X never reached the top 8, so nothing ever trades.
    expect(band.policySells + band.policyBuys).toBe(0);
  });
});

describe("simulateTopN — universe membership", () => {
  it("treats disappearance/reappearance as universe events, not trades", () => {
    const panel = [
      topnDate("2026-01-01", 192),
      topnDate("2026-01-08", null),
      topnDate("2026-01-15", 192),
    ];
    const result = simulateTopN(panel, TOP_8_12);
    expect(
      result.events.filter((e) => e.symbol === "X").map((e) => e.kind),
    ).toEqual(["universe-enter-held", "universe-exit", "universe-enter-held"]);
    expect(xTrades(result)).toEqual([]);
    // Unlike the percentile band, a top-N basket must refill a vacated
    // slot: X's exit promotes F08 to rank 8 → bought; X's return demotes
    // F08 to rank 9, inside the band → kept (no sell).
    expect(result.policySells).toBe(0);
    expect(
      result.events.filter((e) => e.kind === "policy-buy"),
    ).toEqual([{ date: "2026-01-08", symbol: "F08", kind: "policy-buy" }]);
  });
});
