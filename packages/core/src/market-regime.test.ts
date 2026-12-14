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

describe("computeMarketRegime — state", () => {
  it("is risk-on when the last close is strictly above the 200-day average", () => {
    // 199 closes at 100, then a last close at 120: average < 120.
    const closes = series(200, (i) => (i === 199 ? 120 : 100));
    const signal = computeMarketRegime(closes);
    if (signal.state === "insufficient-data") throw new Error("unexpected");
    expect(signal.state).toBe("risk-on");
    expect(signal.lastClose).toBe(120);
    expect(signal.lastCloseDate).toBe("2026-12-11");
    expect(signal.movingAverage).toBeCloseTo((199 * 100 + 120) / 200, 10);
    expect(signal.distancePct).toBeGreaterThan(0);
  });

  it("is risk-off when the last close is below the average", () => {
    const closes = series(200, (i) => (i === 199 ? 80 : 100));
    const signal = computeMarketRegime(closes);
    expect(signal.state).toBe("risk-off");
    if (signal.state === "insufficient-data") throw new Error("unexpected");
    expect(signal.distancePct).toBeLessThan(0);
  });

  it("is risk-off when the last close exactly equals the average (tie is out)", () => {
    // All 200 closes at 100 → average exactly 100 = last close.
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
    expect(signal.state).toBe("risk-off"); // 100 === 100 → tie → off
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
