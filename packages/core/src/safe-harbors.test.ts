import { describe, expect, it } from "vitest";
import {
  SAFE_HARBOR_FUNDS,
  SAFE_HARBOR_YIELD_BARS,
  SAFE_HARBOR_YIELD_MIN_BARS,
  SAFE_HARBORS_SCHEMA_VERSION,
  computeTrailingYieldPct,
  type SafeHarborBar,
} from "./safe-harbors.js";

/** n consecutive weekday closes starting 2026-06-01 (a Monday), each
 * bar's adjClose produced by `value(i)`. */
function weekdayBars(n: number, value: (i: number) => number): SafeHarborBar[] {
  const bars: SafeHarborBar[] = [];
  const d = new Date(Date.UTC(2026, 5, 1));
  let i = 0;
  while (bars.length < n) {
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) {
      bars.push({ date: d.toISOString().slice(0, 10), adjClose: value(i) });
      i++;
    }
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return bars;
}

function calendarDays(a: string, b: string): number {
  return (Date.parse(b) - Date.parse(a)) / 86400000;
}

describe("SAFE_HARBOR_FUNDS", () => {
  it("lists the trusted Treasury-backed menu with notes", () => {
    const symbols = SAFE_HARBOR_FUNDS.map((f) => f.symbol);
    expect(symbols).toEqual(["BIL", "BOXX", "SGOV", "CLIP", "USFR", "TFLO"]);
    for (const fund of SAFE_HARBOR_FUNDS) {
      expect(fund.name.length).toBeGreaterThan(0);
      expect(fund.note.length).toBeGreaterThan(0);
    }
    expect(SAFE_HARBORS_SCHEMA_VERSION).toBe(1);
  });
});

describe("computeTrailingYieldPct", () => {
  it("annualizes the window's total return over its calendar span", () => {
    // 64 closes -> 63 returns; total growth exactly +1%.
    const growth = Math.pow(1.01, 1 / SAFE_HARBOR_YIELD_BARS);
    const bars = weekdayBars(SAFE_HARBOR_YIELD_BARS + 1, (i) =>
      100 * Math.pow(growth, i),
    );
    const result = computeTrailingYieldPct(bars);
    expect(result).not.toBeNull();
    const days = calendarDays(result!.windowStart, result!.windowEnd);
    expect(result!.windowEnd).toBe(bars[bars.length - 1]!.date);
    expect(result!.windowStart).toBe(bars[0]!.date);
    expect(result!.yieldPct).toBeCloseTo(
      (Math.pow(1.01, 365.25 / days) - 1) * 100,
      10,
    );
  });

  it("uses only the trailing SAFE_HARBOR_YIELD_BARS returns when history is longer", () => {
    // Earlier bars double every day; if they entered the window the
    // yield would be astronomical.
    const growth = Math.pow(1.01, 1 / SAFE_HARBOR_YIELD_BARS);
    const n = SAFE_HARBOR_YIELD_BARS + 1;
    const noisy = weekdayBars(n + 40, (i) =>
      i < 40 ? Math.pow(2, i) : 1e12 * Math.pow(growth, i - 40),
    );
    const clean = computeTrailingYieldPct(noisy.slice(40));
    const sliced = computeTrailingYieldPct(noisy);
    expect(sliced).not.toBeNull();
    expect(sliced!.yieldPct).toBeCloseTo(clean!.yieldPct, 10);
    expect(sliced!.windowStart).toBe(noisy[40]!.date);
  });

  it("accepts a short history down to the minimum, annualized over its own span", () => {
    const bars = weekdayBars(SAFE_HARBOR_YIELD_MIN_BARS + 1, (i) =>
      100 * Math.pow(1.0001, i),
    );
    const result = computeTrailingYieldPct(bars);
    expect(result).not.toBeNull();
    const days = calendarDays(bars[0]!.date, bars[bars.length - 1]!.date);
    const total =
      Math.pow(1.0001, SAFE_HARBOR_YIELD_MIN_BARS) /
      Math.pow(1.0001, 0);
    expect(result!.yieldPct).toBeCloseTo(
      (Math.pow(total, 365.25 / days) - 1) * 100,
      10,
    );
  });

  it("returns null below the minimum window", () => {
    const bars = weekdayBars(SAFE_HARBOR_YIELD_MIN_BARS, () => 100);
    expect(computeTrailingYieldPct(bars)).toBeNull();
  });

  it("returns null on empty input", () => {
    expect(computeTrailingYieldPct([])).toBeNull();
  });

  it("sorts unsorted input, keeps the later duplicate, drops junk closes", () => {
    const clean = weekdayBars(SAFE_HARBOR_YIELD_BARS + 1, (i) => 100 + i / 100);
    const shuffled = [...clean].reverse();
    // Early duplicate of the last date (should lose to the later entry)
    // plus junk rows that must be ignored entirely.
    const lastDate = clean[clean.length - 1]!.date;
    const polluted: SafeHarborBar[] = [
      { date: lastDate, adjClose: 9999 },
      ...shuffled,
      { date: "2026-07-01", adjClose: Number.NaN },
      { date: "2026-07-02", adjClose: 0 },
      { date: "2026-07-03", adjClose: -5 },
    ];
    // Re-set the duplicate so the LAST occurrence carries the clean value.
    const result = computeTrailingYieldPct(polluted);
    const expected = computeTrailingYieldPct(clean);
    expect(result).not.toBeNull();
    expect(result!.yieldPct).toBeCloseTo(expected!.yieldPct, 10);
    expect(result!.windowEnd).toBe(lastDate);
  });
});
