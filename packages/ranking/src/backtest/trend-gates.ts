/**
 * Pure trend-gate functions for the trend-gate backtest
 * (scripts/backtest-trend-gate.ts). Framework-free and I/O-free: each
 * gate is a boolean computed ONLY from price bars dated at or before
 * the signal date, so a backtest evaluating it point-in-time cannot
 * leak future information through this module.
 *
 * Conventions, shared by every function here:
 *  - Bars with `complete: false` (an in-progress session, mirroring
 *    MarketRegimeClose) are never used.
 *  - Bars after the signal date are never used.
 *  - Bars are sorted and deduped by date internally (later entry wins),
 *    so callers may pass raw cached chart series.
 *  - `null` means "gate undefined here" (insufficient or stale
 *    history) — callers must exclude the observation, never treat it
 *    as a fail.
 *  - Threshold semantics: G1 and G3 pass AT the threshold ("at or
 *    above", "within"); G2 requires strictly positive.
 *
 * The caller chooses the price basis per gate (the backtest feeds
 * split-adjusted raw closes to the price-level gates G1/G3 and
 * dividend-adjusted closes to the return gates G2/G0).
 */

export type TrendBar = {
  date: string; // ISO yyyy-mm-dd
  close: number;
  /** false marks an in-progress bar; absent/true means complete. */
  complete?: boolean;
};

/** Max calendar-day gap between the signal date and the newest usable
 * bar before the name is considered to have no current price (holiday
 * stretches are ~4 days; anything longer is a halt or delisting). */
const SIGNAL_MAX_GAP_DAYS = 14;

/** Max calendar-day gap allowed when locating a trailing anchor bar
 * (e.g. "the close 6 months ago"). Looser than the signal-date gap so
 * one missing month-end print doesn't void a year-old anchor. */
const ANCHOR_MAX_GAP_DAYS = 31;

/** Minimum daily bars required inside the trailing 12-month window for
 * the near-high gate (G3) — roughly 85% of a trading year. */
const NEAR_HIGH_MIN_BARS = 180;

function dayDiff(aIso: string, bIso: string): number {
  return (
    (Date.parse(`${bIso}T00:00:00Z`) - Date.parse(`${aIso}T00:00:00Z`)) /
    86400000
  );
}

/** Shift an ISO date by `n` calendar months (negative = back), clamping
 * the day to the target month's length (2026-10-31 −6 → 2026-04-30). */
export function shiftMonths(iso: string, n: number): string {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7));
  const d = Number(iso.slice(8, 10));
  const lastDay = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  const target = new Date(Date.UTC(y, m - 1 + n, Math.min(d, lastDay)));
  return target.toISOString().slice(0, 10);
}

/** Complete, positive, finite bars at or before the signal date —
 * ascending, deduped by date (later entry wins). */
export function usableBars(bars: readonly TrendBar[], signalDate: string): TrendBar[] {
  const byDate = new Map<string, TrendBar>();
  for (const b of bars) {
    if (b.complete === false) continue;
    if (!Number.isFinite(b.close) || b.close <= 0) continue;
    if (b.date > signalDate) continue;
    byDate.set(b.date, b);
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

/** Newest usable bar at or before `asOf`, or null when the nearest one
 * is more than `maxGapDays` old (truncated/delisted series). */
export function lastCloseAtOrBefore(
  bars: readonly TrendBar[],
  asOf: string,
  maxGapDays: number = SIGNAL_MAX_GAP_DAYS,
): TrendBar | null {
  const u = usableBars(bars, asOf);
  const last = u[u.length - 1];
  if (!last) return null;
  return dayDiff(last.date, asOf) <= maxGapDays ? last : null;
}

/** Last usable bar of each calendar month, ascending. */
function monthEndSeries(bars: readonly TrendBar[], signalDate: string): TrendBar[] {
  const u = usableBars(bars, signalDate);
  const byMonth = new Map<string, TrendBar>();
  for (const b of u) byMonth.set(b.date.slice(0, 7), b); // ascending → last wins
  return [...byMonth.values()];
}

/**
 * G1 (primary): latest month-end close at or above the simple average
 * of the last `months` month-end closes (current month included —
 * Faber's 10-month rule). Null when fewer than `months` month-ends
 * exist or the newest month-end is not in the signal month (stale /
 * delisted series).
 */
export function gateTrendMonthlySma(
  bars: readonly TrendBar[],
  signalDate: string,
  months = 10,
): boolean | null {
  const series = monthEndSeries(bars, signalDate);
  if (series.length < months) return null;
  const last = series[series.length - 1]!;
  if (last.date.slice(0, 7) !== signalDate.slice(0, 7)) return null;
  const window = series.slice(-months);
  const sma = window.reduce((s, b) => s + b.close, 0) / months;
  return last.close >= sma;
}

/**
 * G1 (daily variant): latest close at or above the simple average of
 * the last `days` usable daily closes. Null when fewer than `days`
 * bars exist or the newest bar is stale relative to the signal date.
 */
export function gateTrendDailySma(
  bars: readonly TrendBar[],
  signalDate: string,
  days = 200,
): boolean | null {
  const u = usableBars(bars, signalDate);
  if (u.length < days) return null;
  const last = u[u.length - 1]!;
  if (dayDiff(last.date, signalDate) > SIGNAL_MAX_GAP_DAYS) return null;
  const window = u.slice(-days);
  const sma = window.reduce((s, b) => s + b.close, 0) / days;
  return last.close >= sma;
}

/** Total return between the anchor bar near `fromIso` and the bar near
 * `toIso`; null when either anchor has no usable bar in reach. */
function returnBetween(
  bars: readonly TrendBar[],
  fromIso: string,
  toIso: string,
  toGapDays: number,
): number | null {
  const end = lastCloseAtOrBefore(bars, toIso, toGapDays);
  if (!end) return null;
  const start = lastCloseAtOrBefore(bars, fromIso, ANCHOR_MAX_GAP_DAYS);
  if (!start) return null;
  if (start.date >= end.date) return null;
  return end.close / start.close - 1;
}

/** G2: trailing `months`-month total return strictly greater than zero
 * (feed dividend-adjusted closes). Zero fails. */
export function gateRecentReturn(
  bars: readonly TrendBar[],
  signalDate: string,
  months = 6,
): boolean | null {
  const r = returnBetween(
    bars,
    shiftMonths(signalDate, -months),
    signalDate,
    SIGNAL_MAX_GAP_DAYS,
  );
  return r === null ? null : r > 0;
}

/** G0 raw value: 12-1 momentum — total return from 12 months ago to
 * 1 month ago (most recent month skipped). The cross-sectional median
 * split happens in the backtest, per date and population. */
export function momentum12m1(
  bars: readonly TrendBar[],
  signalDate: string,
): number | null {
  return returnBetween(
    bars,
    shiftMonths(signalDate, -12),
    shiftMonths(signalDate, -1),
    ANCHOR_MAX_GAP_DAYS,
  );
}

/**
 * G3: signal-date price within `within` (default 25%) of the highest
 * usable daily close over the trailing `lookbackMonths`. Passing AT
 * exactly 25% below the high counts as within. Null when the signal
 * date has no current price or the window holds fewer than
 * NEAR_HIGH_MIN_BARS daily bars.
 */
export function gateNearHigh(
  bars: readonly TrendBar[],
  signalDate: string,
  lookbackMonths = 12,
  within = 0.25,
): boolean | null {
  const price = lastCloseAtOrBefore(bars, signalDate);
  if (!price) return null;
  const windowStart = shiftMonths(signalDate, -lookbackMonths);
  const window = usableBars(bars, signalDate).filter((b) => b.date > windowStart);
  if (window.length < NEAR_HIGH_MIN_BARS) return null;
  let high = 0;
  for (const b of window) if (b.close > high) high = b.close;
  return price.close >= (1 - within) * high;
}
