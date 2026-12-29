import { describe, expect, it } from "vitest";
import {
  computeMarketRegime,
  pctDistance,
  MARKET_REGIME_LOOKBACK,
  type MarketRegimeClose,
} from "./market-regime.js";

/**
 * Build `n` daily closes ending 2026-12-11, walking backwards one
 * calendar day per bar (gaps are irrelevant to the rule — weekends and
 * holidays are gaps in real data too). `value(i)` gives the close for
 * bar i, where i = 0 is the OLDEST bar and i = n-1 the most recent.
 */
function series(n: number, value: (i: number) => number): MarketRegimeClose[] {
  const out: MarketRegimeClose[] = [];
  const end = Date.UTC(2026, 11, 11);
  for (let i = 0; i < n; i += 1) {
    const d = new Date(end - (n - 1 - i) * 86400000);
    out.push({ date: d.toISOString().slice(0, 10), close: value(i) });
  }
  return out;
}

describe("computeMarketRegime — band state machine", () => {
  it("flips risk-on when a close breaks strictly above average × 1.005", () => {
    // 199 closes at 100, then a last close at 120: avg 100.1, entry
    // threshold 100.6005 — well cleared.
    const closes = series(200, (i) => (i === 199 ? 120 : 100));
    const signal = computeMarketRegime(closes);
    if (signal.state === "insufficient-data") throw new Error("unexpected");
    expect(signal.state).toBe("risk-on");
    expect(signal.lastClose).toBe(120);
    expect(signal.lastCloseDate).toBe("2026-12-11");
    expect(signal.movingAverage).toBeCloseTo((199 * 100 + 120) / 200, 10);
    expect(signal.distancePct).toBeGreaterThan(0);
  });

  it("stays risk-off when the close is above the average but inside the band", () => {
    // Last close 100.3 > avg 100.0015, but below the 100.5017 entry
    // threshold — the plain cross would say risk-on, the band holds off.
    const closes = series(200, (i) => (i === 199 ? 100.3 : 100));
    const signal = computeMarketRegime(closes);
    expect(signal.state).toBe("risk-off");
  });

  it("holds risk-on through a dip into the band after an entry", () => {
    // Enter at 120, then close at 100: inside the ±0.5% band around
    // the ~100.1 average → the state machine keeps risk-on (the plain
    // cross would have flipped off — the Dec 2026 whipsaw case).
    const closes = series(201, (i) => (i === 199 ? 120 : 100));
    const signal = computeMarketRegime(closes);
    if (signal.state === "insufficient-data") throw new Error("unexpected");
    expect(signal.state).toBe("risk-on");
    expect(signal.lastClose).toBe(100);
  });

  it("flips risk-off only when a close breaks strictly below average × 0.995", () => {
    // After the 120 entry, 99.7 stays in band; 99.0 breaks the floor.
    const holding = series(201, (i) => (i === 199 ? 120 : i === 200 ? 99.7 : 100));
    expect(computeMarketRegime(holding).state).toBe("risk-on");
    const exited = series(202, (i) =>
      i === 199 ? 120 : i === 200 ? 99.7 : i === 201 ? 99.0 : 100,
    );
    expect(computeMarketRegime(exited).state).toBe("risk-off");
  });

  it("keeps the risk-off seed when every close sits inside the band (ties hold)", () => {
    // All 200 closes at 100 → every evaluated bar is exactly at the
    // average: never breaks either band edge → seeded risk-off holds.
    const closes = series(200, () => 100);
    const signal = computeMarketRegime(closes);
    expect(signal.state).toBe("risk-off");
    if (signal.state === "insufficient-data") throw new Error("unexpected");
    expect(signal.distancePct).toBe(0);
  });

  it("averages only the most recent 200 closes of a longer series", () => {
    // 100 old closes at 1000 would drag the average up if included.
    const closes = [
      ...series(300, (i) => (i < 100 ? 1000 : 100)),
    ];
    const signal = computeMarketRegime(closes);
    if (signal.state === "insufficient-data") throw new Error("unexpected");
    expect(signal.movingAverage).toBeCloseTo(100, 10);
    expect(signal.state).toBe("risk-off"); // in-band forever → seed holds
  });
});

describe("computeMarketRegime — next-close flip levels", () => {
  it("solves entryClose and exitClose with the incoming close inside the window", () => {
    const closes = series(200, () => 100);
    const signal = computeMarketRegime(closes);
    if (signal.state === "insufficient-data") throw new Error("unexpected");
    // S = sum of the latest 199 closes = 19900.
    expect(signal.entryClose).toBeCloseTo((1.005 * 19900) / (200 - 1.005), 10);
    expect(signal.exitClose).toBeCloseTo((0.995 * 19900) / (200 - 0.995), 10);
  });

  it("a next close a cent past entryClose enters; a cent short holds off", () => {
    const flat = series(200, () => 100);
    const base = computeMarketRegime(flat);
    if (base.state === "insufficient-data") throw new Error("unexpected");
    const withNext = (close: number) =>
      computeMarketRegime([...flat, { date: "2026-12-12", close }]);
    expect(withNext(base.entryClose + 0.01).state).toBe("risk-on");
    expect(withNext(base.entryClose - 0.01).state).toBe("risk-off");
  });

  it("a next close a cent past exitClose exits; a cent short holds on", () => {
    // In risk-on via the 120 entry, then probe the exit boundary.
    const inOn = series(201, (i) => (i === 199 ? 120 : 100));
    const base = computeMarketRegime(inOn);
    if (base.state === "insufficient-data") throw new Error("unexpected");
    expect(base.state).toBe("risk-on");
    const withNext = (close: number) =>
      computeMarketRegime([...inOn, { date: "2026-12-13", close }]);
    expect(withNext(base.exitClose - 0.01).state).toBe("risk-off");
    expect(withNext(base.exitClose + 0.01).state).toBe("risk-on");
  });
});

describe("computeMarketRegime — insufficient data", () => {
  it("returns insufficient-data below 200 completed closes, with counts", () => {
    const signal = computeMarketRegime(series(199, () => 100));
    expect(signal).toEqual({
      state: "insufficient-data",
      completedCloses: 199,
      required: MARKET_REGIME_LOOKBACK,
    });
  });

  it("partial bars do not count toward the 200", () => {
    const closes = series(200, () => 100);
    closes[closes.length - 1]!.complete = false;
    const signal = computeMarketRegime(closes);
    expect(signal.state).toBe("insufficient-data");
    if (signal.state !== "insufficient-data") throw new Error("unexpected");
    expect(signal.completedCloses).toBe(199);
  });
});

describe("computeMarketRegime — input hygiene", () => {
  it("excludes a partial current-day bar from both the average and the state", () => {
    // 200 completed closes end at 90 (below their average of ~100);
    // an in-progress bar at 500 would flip the state if it leaked in.
    const closes = series(200, (i) => (i === 199 ? 90 : 100));
    closes.push({ date: "2026-12-12", close: 500, complete: false });
    const signal = computeMarketRegime(closes);
    if (signal.state === "insufficient-data") throw new Error("unexpected");
    expect(signal.state).toBe("risk-off");
    expect(signal.lastClose).toBe(90);
    expect(signal.lastCloseDate).toBe("2026-12-11");
  });

  it("sorts an unsorted series by date before computing", () => {
    const sorted = series(200, (i) => (i === 199 ? 120 : 100));
    const shuffled = [...sorted].reverse();
    expect(computeMarketRegime(shuffled)).toEqual(computeMarketRegime(sorted));
  });

  it("keeps the later entry when two bars share a date", () => {
    const closes = series(200, (i) => (i === 199 ? 80 : 100));
    // A corrected re-print of the same last date, now above the average.
    closes.push({ date: "2026-12-11", close: 120 });
    const signal = computeMarketRegime(closes);
    if (signal.state === "insufficient-data") throw new Error("unexpected");
    expect(signal.state).toBe("risk-on");
    expect(signal.lastClose).toBe(120);
  });

  it("drops non-finite and non-positive closes", () => {
    const closes = series(200, () => 100);
    closes.push({ date: "2026-12-12", close: Number.NaN });
    closes.push({ date: "2026-12-13", close: 0 });
    const signal = computeMarketRegime(closes);
    if (signal.state === "insufficient-data") throw new Error("unexpected");
    expect(signal.lastClose).toBe(100);
    expect(signal.lastCloseDate).toBe("2026-12-11");
  });
});

describe("pctDistance", () => {
  it("is the signed percentage of value vs base", () => {
    expect(pctDistance(110, 100)).toBeCloseTo(10, 10);
    expect(pctDistance(95, 100)).toBeCloseTo(-5, 10);
    expect(pctDistance(100, 100)).toBe(0);
  });
});
