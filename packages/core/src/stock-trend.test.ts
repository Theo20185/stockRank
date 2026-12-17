import { describe, expect, it } from "vitest";
import type { MonthlyClose } from "./snapshot.js";
import {
  STOCK_TREND_NEAR_HIGH_PCT,
  STOCK_TREND_SMA_MONTHS,
  computeStockTrend,
} from "./stock-trend.js";

/** n monthly closes ending 2026-12-01, oldest → newest. */
function months(closes: number[]): MonthlyClose[] {
  const out: MonthlyClose[] = [];
  const n = closes.length;
  for (let i = 0; i < n; i++) {
    // Walk back from Dec 2026: i = 0 is the oldest.
    const monthsBack = n - 1 - i;
    const d = new Date(Date.UTC(2026, 11 - monthsBack, 1));
    out.push({
      date: d.toISOString().slice(0, 10),
      close: closes[i]!,
    });
  }
  return out;
}

/** Inputs that pass the near-high leg so trend tests isolate the SMA leg. */
const NEAR_HIGH_PASS = { price: 100, yearHigh: 100 };

describe("computeStockTrend — 10-month SMA leg", () => {
  it("passes when the newest monthly close equals the SMA (tie passes)", () => {
    const signal = computeStockTrend({
      monthlyCloses: months(Array(10).fill(100)),
      ...NEAR_HIGH_PASS,
    });
    expect(signal.aboveSma10m).toBe(true);
    expect(signal.smaDistancePct).toBe(0);
  });

  it("fails when the newest monthly close is below the SMA", () => {
    const closes = [...Array(9).fill(100), 90]; // mean 99, newest 90
    const signal = computeStockTrend({
      monthlyCloses: months(closes),
      ...NEAR_HIGH_PASS,
    });
    expect(signal.aboveSma10m).toBe(false);
    expect(signal.smaDistancePct).toBeCloseTo((90 / 99 - 1) * 100, 6);
  });

  it("uses only the last 10 closes — older entries are ignored", () => {
    // Four ancient 1000s would sink the newest close if averaged in.
    const closes = [...Array(4).fill(1000), ...Array(10).fill(100)];
    const signal = computeStockTrend({
      monthlyCloses: months(closes),
      ...NEAR_HIGH_PASS,
    });
    expect(signal.aboveSma10m).toBe(true);
    expect(signal.state).toBe("pass");
  });

  it("returns null with fewer than 10 monthly closes", () => {
    const signal = computeStockTrend({
      monthlyCloses: months(Array(9).fill(100)),
      ...NEAR_HIGH_PASS,
    });
    expect(signal.aboveSma10m).toBeNull();
    expect(signal.smaDistancePct).toBeNull();
    expect(signal.state).toBeNull();
  });

  it("returns null when monthlyCloses is undefined (pre-field snapshots)", () => {
    const signal = computeStockTrend({
      monthlyCloses: undefined,
      ...NEAR_HIGH_PASS,
    });
    expect(signal.aboveSma10m).toBeNull();
    expect(signal.state).toBeNull();
  });

  it("drops non-positive and non-finite closes before counting", () => {
    // 10 entries but one is 0 → only 9 usable → null.
    const closes = [...Array(9).fill(100), 0];
    const signal = computeStockTrend({
      monthlyCloses: months(closes),
      ...NEAR_HIGH_PASS,
    });
    expect(signal.aboveSma10m).toBeNull();
  });

  it("sorts by date and keeps the later entry on duplicate dates", () => {
    const base = months(Array(10).fill(100));
    // Duplicate of the newest month: an earlier 200 print superseded
    // by a 50 print. Keeping the later (50) makes the gate fail.
    const dup: MonthlyClose[] = [
      { date: base[base.length - 1]!.date, close: 200 },
      ...base.slice(0, -1),
      { date: base[base.length - 1]!.date, close: 50 },
    ];
    // Shuffled order on top: the function must sort.
    const signal = computeStockTrend({
      monthlyCloses: dup,
      ...NEAR_HIGH_PASS,
    });
    expect(signal.aboveSma10m).toBe(false);
  });
});

describe("computeStockTrend — near-high leg", () => {
  const SMA_PASS = { monthlyCloses: months(Array(10).fill(100)) };

  it("passes exactly at the 25% threshold (tie passes)", () => {
    const signal = computeStockTrend({
      ...SMA_PASS,
      price: 75,
      yearHigh: 100,
    });
    expect(signal.nearHigh).toBe(true);
    expect(signal.pctOffYearHigh).toBe(25);
  });

  it("fails just past the threshold", () => {
    const signal = computeStockTrend({
      ...SMA_PASS,
      price: 74.99,
      yearHigh: 100,
    });
    expect(signal.nearHigh).toBe(false);
    expect(signal.state).toBe("fail");
  });

  it("passes at the high (0% off)", () => {
    const signal = computeStockTrend({
      ...SMA_PASS,
      price: 112,
      yearHigh: 100,
    });
    expect(signal.nearHigh).toBe(true);
    expect(signal.pctOffYearHigh).toBe(0);
  });

  it("returns null on degenerate yearHigh instead of reading as at-the-high", () => {
    const signal = computeStockTrend({ ...SMA_PASS, price: 100, yearHigh: 0 });
    expect(signal.nearHigh).toBeNull();
    expect(signal.pctOffYearHigh).toBeNull();
    expect(signal.state).toBeNull();
  });

  it("returns null on degenerate price", () => {
    const signal = computeStockTrend({ ...SMA_PASS, price: 0, yearHigh: 100 });
    expect(signal.nearHigh).toBeNull();
    expect(signal.state).toBeNull();
  });
});

describe("computeStockTrend — combined state", () => {
  it("passes only when both legs pass", () => {
    const signal = computeStockTrend({
      monthlyCloses: months(Array(10).fill(100)),
      price: 90,
      yearHigh: 100,
    });
    expect(signal.state).toBe("pass");
  });

  it("fails when the SMA leg fails even if near the high", () => {
    const signal = computeStockTrend({
      monthlyCloses: months([...Array(9).fill(100), 80]),
      price: 95,
      yearHigh: 100,
    });
    expect(signal.state).toBe("fail");
  });

  it("fails when far off the high even if the SMA leg is null", () => {
    const signal = computeStockTrend({
      monthlyCloses: months(Array(5).fill(100)),
      price: 50,
      yearHigh: 100,
    });
    expect(signal.aboveSma10m).toBeNull();
    expect(signal.nearHigh).toBe(false);
    expect(signal.state).toBe("fail");
  });

  it("is null when nothing failed but a leg is unknown", () => {
    const signal = computeStockTrend({
      monthlyCloses: months(Array(5).fill(100)),
      price: 90,
      yearHigh: 100,
    });
    expect(signal.nearHigh).toBe(true);
    expect(signal.state).toBeNull();
  });
});

describe("constants", () => {
  it("freezes the backtested thresholds", () => {
    expect(STOCK_TREND_SMA_MONTHS).toBe(10);
    expect(STOCK_TREND_NEAR_HIGH_PCT).toBe(25);
  });
});
