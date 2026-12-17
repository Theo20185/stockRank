/**
 * Per-stock entry trend signal: the two standout gates from the
 * 2026-12-16 trend-gate backtest (docs/backtest-trend-gate-2026-12-16.md),
 * evaluated "as of today" on snapshot data the app already carries.
 * Display-only — nothing in the ranking / fair-value / options paths
 * consumes this. See docs/specs/entry-signals.md.
 *
 * Pure and framework-free (precedent: market-regime.ts) so the same
 * function runs in rank() and in tests without fixtures beyond the
 * snapshot types.
 */

import type { MonthlyClose } from "./snapshot.js";
import { pctOffHigh } from "./snapshot.js";

/** Faber 10-month SMA window — frozen from the backtest (gate G1m). */
export const STOCK_TREND_SMA_MONTHS = 10;
/** Near-high threshold in percent off the 52-week high (gate G3). */
export const STOCK_TREND_NEAR_HIGH_PCT = 25;

export type StockTrendSignal = {
  /** pass = both legs true; fail = either leg false; null = nothing
   * false but a leg is unknown (insufficient data). */
  state: "pass" | "fail" | null;
  /** Newest monthly close ≥ mean of the last 10 monthly closes
   * (newest included; ties pass). Null with < 10 usable closes. */
  aboveSma10m: boolean | null;
  /** Price within 25% of the 52-week high (ties pass). Null on
   * degenerate price/yearHigh inputs. */
  nearHigh: boolean | null;
  /** Signed % of the newest monthly close vs the 10-month SMA. */
  smaDistancePct: number | null;
  /** % below the 52-week high (0 = at or above the high). */
  pctOffYearHigh: number | null;
};

export type StockTrendInput = {
  /** Trailing month-end closes; the newest entry is the in-progress
   * month, so the SMA leg is the Faber rule evaluated as of today. */
  monthlyCloses: MonthlyClose[] | undefined;
  /** Current price (near-high leg only; the SMA leg is self-contained
   * on the monthly series). */
  price: number;
  /** Trailing 52-week high from the quote. */
  yearHigh: number;
};

export function computeStockTrend(input: StockTrendInput): StockTrendSignal {
  // --- SMA leg -----------------------------------------------------
  let aboveSma10m: boolean | null = null;
  let smaDistancePct: number | null = null;
  const usable = (input.monthlyCloses ?? []).filter(
    (m) => Number.isFinite(m.close) && m.close > 0,
  );
  // Stable sort by date; on duplicate dates the later array entry
  // survives the de-dup below.
  usable.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const byDate = new Map<string, MonthlyClose>();
  for (const m of usable) byDate.set(m.date, m);
  const closes = [...byDate.values()];
  if (closes.length >= STOCK_TREND_SMA_MONTHS) {
    const window = closes.slice(-STOCK_TREND_SMA_MONTHS);
    const sma =
      window.reduce((sum, m) => sum + m.close, 0) / STOCK_TREND_SMA_MONTHS;
    const newest = window[window.length - 1]!.close;
    aboveSma10m = newest >= sma;
    smaDistancePct = (newest / sma - 1) * 100;
  }

  // --- Near-high leg -----------------------------------------------
  // pctOffHigh() returns 0 on degenerate inputs, which would read as
  // "at the high" — guard those to null instead.
  let nearHigh: boolean | null = null;
  let offHigh: number | null = null;
  if (input.price > 0 && input.yearHigh > 0) {
    offHigh = pctOffHigh(input.price, input.yearHigh);
    nearHigh = offHigh <= STOCK_TREND_NEAR_HIGH_PCT;
  }

  // --- Combined ----------------------------------------------------
  const state: StockTrendSignal["state"] =
    aboveSma10m === false || nearHigh === false
      ? "fail"
      : aboveSma10m === true && nearHigh === true
        ? "pass"
        : null;

  return { state, aboveSma10m, nearHigh, smaDistancePct, pctOffYearHigh: offHigh };
}
