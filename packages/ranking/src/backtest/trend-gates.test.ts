import { describe, expect, it } from "vitest";
import {
  gateNearHigh,
  gateRecentReturn,
  gateTrendDailySma,
  gateTrendMonthlySma,
  lastCloseAtOrBefore,
  momentum12m1,
  shiftMonths,
  type TrendBar,
} from "./trend-gates.js";

/** n consecutive calendar-day bars ending at `end` (inclusive). */
function dailyBars(end: string, n: number, close: number | ((i: number) => number)): TrendBar[] {
  const endMs = Date.parse(`${end}T00:00:00Z`);
  const out: TrendBar[] = [];
  for (let i = 0; i < n; i += 1) {
    const d = new Date(endMs - (n - 1 - i) * 86400000).toISOString().slice(0, 10);
    out.push({ date: d, close: typeof close === "number" ? close : close(i) });
  }
  return out;
}

/** One month-end bar per month, ending at `endMonth` (YYYY-MM). */
function monthlyBars(endMonth: string, n: number, closes: number[]): TrendBar[] {
  const [y, m] = endMonth.split("-").map(Number) as [number, number];
  const out: TrendBar[] = [];
  for (let i = 0; i < n; i += 1) {
    const monthsBack = n - 1 - i;
    const d = new Date(Date.UTC(y, m - monthsBack, 0)); // day 0 = last day of prior month
    out.push({ date: d.toISOString().slice(0, 10), close: closes[i]! });
  }
  return out;
}

describe("shiftMonths", () => {
  it("shifts back by calendar months, clamping to month length", () => {
    expect(shiftMonths("2026-10-31", -6)).toBe("2026-04-30");
    expect(shiftMonths("2026-03-31", -1)).toBe("2026-02-28");
    expect(shiftMonths("2026-06-15", -12)).toBe("2025-06-15");
  });
});

describe("lastCloseAtOrBefore", () => {
  it("returns null for a delisted name whose series ends long before the signal date", () => {
    const bars = dailyBars("2020-03-15", 30, 50);
    expect(lastCloseAtOrBefore(bars, "2020-06-30", 14)).toBeNull();
  });

  it("skips a partial newest bar and returns the prior complete close", () => {
    const bars = dailyBars("2020-06-30", 10, 100);
    bars[bars.length - 1] = { date: "2020-06-30", close: 55, complete: false };
    const got = lastCloseAtOrBefore(bars, "2020-06-30", 14);
    expect(got?.date).toBe("2020-06-29");
    expect(got?.close).toBe(100);
  });
});

describe("gateTrendMonthlySma (G1 primary, 10-month)", () => {
  it("passes when the latest month-end close is exactly at the SMA (at-or-above)", () => {
    // Nine closes at 100 and a final 100 → SMA 100, price 100 → pass.
    const bars = monthlyBars("2020-12", 10, Array(10).fill(100));
    expect(gateTrendMonthlySma(bars, "2020-12-31")).toBe(true);
  });

  it("fails when the latest close is below the SMA", () => {
    const closes = [...Array(9).fill(100), 99]; // SMA 99.9, price 99
    const bars = monthlyBars("2020-12", 10, closes);
    expect(gateTrendMonthlySma(bars, "2020-12-31")).toBe(false);
  });

  it("returns null on insufficient history (9 month-ends)", () => {
    const bars = monthlyBars("2020-12", 9, Array(9).fill(100));
    expect(gateTrendMonthlySma(bars, "2020-12-31")).toBeNull();
  });

  it("returns null for a truncated (delisted) series whose last month-end is stale", () => {
    const bars = monthlyBars("2020-03", 24, Array(24).fill(100));
    expect(gateTrendMonthlySma(bars, "2020-06-30")).toBeNull();
  });

  it("ignores a partial bar in the signal month and uses the prior complete bar as that month-end", () => {
    // Nine complete month-ends Mar–Nov 2020, a complete 12-30 bar, and
    // an in-progress 12-31 bar far below the SMA. If the partial bar
    // leaked in as December's month-end, the gate would fail.
    const bars = [
      ...monthlyBars("2020-11", 9, Array(9).fill(100)),
      { date: "2020-12-30", close: 100 },
      { date: "2020-12-31", close: 10, complete: false },
    ];
    expect(gateTrendMonthlySma(bars, "2020-12-31")).toBe(true);
  });
});

describe("gateTrendDailySma (G1 daily variant, 200-day)", () => {
  it("passes at exactly the SMA and fails just below it", () => {
    const flat = dailyBars("2020-12-31", 200, 100);
    expect(gateTrendDailySma(flat, "2020-12-31")).toBe(true);
    const below = dailyBars("2020-12-31", 200, (i) => (i === 199 ? 99 : 100));
    expect(gateTrendDailySma(below, "2020-12-31")).toBe(false);
  });

  it("returns null with fewer than 200 usable bars, counting a partial newest bar as unusable", () => {
    expect(gateTrendDailySma(dailyBars("2020-12-31", 199, 100), "2020-12-31")).toBeNull();
    const bars = dailyBars("2020-12-31", 200, 100);
    bars[199] = { ...bars[199]!, complete: false };
    expect(gateTrendDailySma(bars, "2020-12-31")).toBeNull();
  });
});

describe("gateRecentReturn (G2, trailing 6-month > 0)", () => {
  it("fails on exactly zero (strictly greater required)", () => {
    const bars = monthlyBars("2020-12", 12, Array(12).fill(100));
    expect(gateRecentReturn(bars, "2020-12-31")).toBe(false);
  });

  it("passes on any positive return", () => {
    const closes = [...Array(11).fill(100), 100.01];
    const bars = monthlyBars("2020-12", 12, closes);
    expect(gateRecentReturn(bars, "2020-12-31")).toBe(true);
  });

  it("returns null when the 6-months-ago anchor has no nearby bar", () => {
    // Series starts 2020-10 — nothing within the anchor window of 2020-06-30.
    const bars = monthlyBars("2020-12", 3, [100, 100, 110]);
    expect(gateRecentReturn(bars, "2020-12-31")).toBeNull();
  });
});

describe("gateNearHigh (G3, within 25% of trailing 12-month high)", () => {
  it("passes exactly at 25% below the high, fails just under", () => {
    // 365 daily bars: high 100 early, then flat at the test price.
    const atBars = dailyBars("2020-12-31", 365, (i) => (i === 0 ? 100 : 75));
    expect(gateNearHigh(atBars, "2020-12-31")).toBe(true);
    const under = dailyBars("2020-12-31", 365, (i) => (i === 0 ? 100 : 74.99));
    expect(gateNearHigh(under, "2020-12-31")).toBe(false);
  });

  it("passes when the price is itself the 12-month high", () => {
    const bars = dailyBars("2020-12-31", 365, (i) => i + 1);
    expect(gateNearHigh(bars, "2020-12-31")).toBe(true);
  });

  it("returns null when the trailing window has too few bars", () => {
    const bars = dailyBars("2020-12-31", 100, 100);
    expect(gateNearHigh(bars, "2020-12-31")).toBeNull();
  });
});

describe("momentum12m1 (G0 raw value)", () => {
  it("computes close(t-1m)/close(t-12m) - 1, skipping the most recent month", () => {
    const bars: TrendBar[] = [
      { date: "2019-12-31", close: 100 },
      { date: "2020-11-30", close: 120 },
      { date: "2020-12-31", close: 999 }, // most recent month skipped
    ];
    expect(momentum12m1(bars, "2020-12-31")).toBeCloseTo(0.2, 10);
  });

  it("returns null when the 12-months-ago anchor is missing", () => {
    const bars: TrendBar[] = [
      { date: "2020-11-30", close: 120 },
      { date: "2020-12-31", close: 130 },
    ];
    expect(momentum12m1(bars, "2020-12-31")).toBeNull();
  });
});
