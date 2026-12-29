import { describe, expect, it } from "vitest";
import {
  smaSeries,
  signalSeries,
  applyLag,
  switchStats,
  simulateSleeve,
  cagrFromWealth,
  maxDrawdown,
  lastTradingDayOfMonthFlags,
  type Variant,
} from "./regime-variants.js";

// ── signal building blocks ───────────────────────────────────────────

describe("smaSeries", () => {
  it("is null until the window fills, then the rolling mean", () => {
    expect(smaSeries([1, 2, 3, 4], 2)).toEqual([null, 1.5, 2.5, 3.5]);
  });
});

describe("lastTradingDayOfMonthFlags", () => {
  it("flags the last date of each calendar month in the series", () => {
    const dates = [
      "2026-01-30",
      "2026-01-31",
      "2026-02-02",
      "2026-02-27",
      "2026-03-02",
    ];
    // Feb's last trading day in this series is 02-27; the final date of
    // the whole series is also flagged (it ends the partial month).
    expect(lastTradingDayOfMonthFlags(dates)).toEqual([
      false,
      true,
      false,
      true,
      true,
    ]);
  });
});

/** Constant-MA fixture: ma = 100 on every bar, warmed up from bar 0. */
function constMa(n: number): Array<number | null> {
  return Array.from({ length: n }, () => 100);
}
const DATES = (n: number) =>
  Array.from({ length: n }, (_, i) => `2026-06-${String(i + 1).padStart(2, "0")}`);

function states(variant: Variant, closes: number[], ma = constMa(closes.length)) {
  return signalSeries(variant, closes, ma, DATES(closes.length));
}

describe("signalSeries — plain cross (shipped rule)", () => {
  it("is in strictly above the MA, out at or below", () => {
    expect(states({ kind: "plain" }, [100.5, 100, 99, 101])).toEqual([
      true,
      false,
      false,
      true,
    ]);
  });

  it("is out while the MA is unwarmed (null)", () => {
    expect(
      signalSeries({ kind: "plain" }, [101, 101], [null, 100], DATES(2)),
    ).toEqual([false, true]);
  });
});

describe("signalSeries — entry band (strict in, plain-cross out)", () => {
  it("enters only above MA·(1+band) but exits at the plain cross", () => {
    // band 1%: entry needs >101, exit at ≤100.
    expect(
      states({ kind: "entryBand", band: 0.01 }, [100.4, 101.2, 100.5, 99.9, 100.6]),
    ).toEqual([false, true, true, false, false]);
  });
});

describe("signalSeries — symmetric band", () => {
  it("enters above MA·(1+band), exits only below MA·(1−band)", () => {
    // ±1%: entry >101, exit <99.
    expect(
      states({ kind: "symBand", band: 0.01 }, [101.2, 99.5, 100.5, 98.9]),
    ).toEqual([true, true, true, false]);
  });
});

describe("signalSeries — N-day confirmation (entry only)", () => {
  it("needs N consecutive closes above the MA to enter; exits immediately", () => {
    expect(
      states({ kind: "confirm", days: 2 }, [101, 99, 101, 101, 99]),
    ).toEqual([false, false, false, true, false]);
  });
});

describe("signalSeries — month-end evaluation", () => {
  it("only changes state on the last trading day of the month", () => {
    const closes = [99, 101, 99, 99, 101];
    const dates = [
      "2026-01-30",
      "2026-01-31", // month-end: above → in
      "2026-02-02", // below, but mid-month → hold
      "2026-02-27", // month-end: below → out
      "2026-03-02", // above, mid-month → hold out (series-final flag flips it in)
    ];
    // Final date is flagged as its (partial) month's last trading day,
    // so the 03-02 close above the MA re-enters.
    expect(
      signalSeries({ kind: "monthEnd" }, closes, constMa(5), dates),
    ).toEqual([false, true, true, false, true]);
  });
});

describe("signalSeries — MA slope filter", () => {
  it("enters only above a rising MA; exits at the plain cross", () => {
    const ma: Array<number | null> = [100, 100, 99.5, 100, 100.5];
    //                 lookback 2 → compare ma[t] vs ma[t−2]
    const closes = [101, 101, 101, 101, 101];
    // t0,t1: no ma[t−2] → slope unknown → out.
    // t2: ma 99.5 vs 100 falling → out. t3: 100 vs 100 flat → out.
    // t4: 100.5 vs 99.5 rising, close above → in.
    expect(
      signalSeries({ kind: "slope", lookback: 2 }, closes, ma, DATES(5)),
    ).toEqual([false, false, false, false, true]);
  });
});

// ── execution and accounting ─────────────────────────────────────────

describe("applyLag", () => {
  it("shifts the signal by the lag, seeding with the initial state", () => {
    expect(applyLag([true, true, false], 1, false)).toEqual([
      false,
      true,
      true,
    ]);
    expect(applyLag([true, true, false], 2, false)).toEqual([
      false,
      false,
      true,
    ]);
  });
});

describe("switchStats", () => {
  it("counts position changes and sub-21-bar round trips", () => {
    const pos = [
      false,
      true, // enter
      true,
      false, // exit after 2 bars in → short round trip
      true, // enter
      ...Array.from({ length: 25 }, () => true),
      false, // exit after 26 bars → not short
    ];
    expect(switchStats(pos)).toEqual({ switches: 4, shortRoundTrips: 1 });
  });
});

describe("simulateSleeve", () => {
  it("compounds 3× daily returns minus fee and borrow drag while in", () => {
    const { wealth } = simulateSleeve({
      pos: [true, true],
      trDaily: [0.01, 0.01],
      rfAnnualPct: [2.52, 2.52], // 2.52%/yr → 0.0001/day
      leverage: 3,
      erAnnual: 0.00252, // → 0.00001/day
      borrowSpreadAnnual: 0,
      offErAnnual: 0,
      switchCost: 0,
    });
    // daily = 3·1% − 2·0.0001 − 0.00001 = 0.02979
    expect(wealth[0]).toBeCloseTo(1.02979, 10);
    expect(wealth[1]).toBeCloseTo(1.02979 ** 2, 8);
  });

  it("accrues rf minus the off-leg fee while out", () => {
    const { wealth } = simulateSleeve({
      pos: [false],
      trDaily: [0.05],
      rfAnnualPct: [5.04], // 0.0002/day
      leverage: 3,
      erAnnual: 0,
      borrowSpreadAnnual: 0,
      offErAnnual: 0.00252, // 0.00001/day
      switchCost: 0,
    });
    expect(wealth[0]).toBeCloseTo(1.00019, 10);
  });

  it("charges the switch cost on the day the position changes", () => {
    const { wealth, switches } = simulateSleeve({
      pos: [true, false],
      trDaily: [0.01, 0.01],
      rfAnnualPct: [0, 0],
      leverage: 3,
      erAnnual: 0,
      borrowSpreadAnnual: 0,
      offErAnnual: 0,
      switchCost: 0.0005,
    });
    expect(wealth[0]).toBeCloseTo(1.03, 10);
    expect(wealth[1]).toBeCloseTo(1.03 * 0.9995, 10);
    expect(switches).toBe(1);
  });

  it("borrow spread adds to the financing drag", () => {
    const base = simulateSleeve({
      pos: [true],
      trDaily: [0],
      rfAnnualPct: [0],
      leverage: 3,
      erAnnual: 0,
      borrowSpreadAnnual: 0,
      offErAnnual: 0,
      switchCost: 0,
    });
    const spread = simulateSleeve({
      pos: [true],
      trDaily: [0],
      rfAnnualPct: [0],
      leverage: 3,
      erAnnual: 0,
      borrowSpreadAnnual: 0.00504, // 2 × 0.00002/day
      offErAnnual: 0,
      switchCost: 0,
    });
    expect(base.wealth[0]).toBeCloseTo(1, 12);
    expect(spread.wealth[0]).toBeCloseTo(1 - 2 * 0.00002, 10);
  });
});

describe("metrics", () => {
  it("cagrFromWealth annualizes over the actual date span", () => {
    // dates[0] is the base close (wealth 1.0); 730 calendar days span.
    expect(
      cagrFromWealth([1.1, 1.21], ["2025-01-01", "2026-01-01", "2027-01-01"]),
    ).toBeCloseTo(1.21 ** (365.25 / 730) - 1, 10);
  });

  it("maxDrawdown finds the deepest peak-to-trough loss", () => {
    expect(maxDrawdown([1.0, 1.5, 0.9, 1.2, 0.84])).toBeCloseTo(0.44, 10);
  });
});
