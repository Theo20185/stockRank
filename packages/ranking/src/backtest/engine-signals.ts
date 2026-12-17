/**
 * Backtest mirrors of the shipped per-stock entry signals
 * (docs/specs/entry-signals.md, commit 40b2b1a). These pin the exact
 * dot semantics — tie handling and null precedence — so the
 * full-engine backtest tests the rule the app actually shows, not an
 * approximation of it. Research-only: nothing in production imports
 * this module.
 */

/**
 * The Value dot: green when the conservative fair-value tail (p25)
 * sits above the price. Mirrors `valueSignalFor` in
 * apps/web/src/components/StockSignals.tsx — `upside` when
 * upsideToP25Pct > 0, `stretched` on 0 and below (ties fail), unknown
 * when the engine produced no range.
 */
export function valueSignal(upsideToP25Pct: number | null): boolean | null {
  if (upsideToP25Pct === null || !Number.isFinite(upsideToP25Pct)) return null;
  return upsideToP25Pct > 0;
}

/**
 * The Trend dot's combined state. Mirrors `computeStockTrend` in
 * packages/core/src/stock-trend.ts: fail when either leg is false
 * (a known-bad leg dominates an unknown one), pass only when both are
 * true, unknown otherwise.
 */
export function trendState(
  aboveSma10m: boolean | null,
  nearHigh: boolean | null,
): boolean | null {
  if (aboveSma10m === false || nearHigh === false) return false;
  if (aboveSma10m === true && nearHigh === true) return true;
  return null;
}

/**
 * The "both dots green" entry read — the way the app presents an
 * attractive entry. Same precedence as the dots themselves: any red
 * dot makes the pair a fail, both green is a pass, a green (or gray)
 * paired with a gray is unknown — never silently a pass.
 */
export function engineSignal(
  value: boolean | null,
  trend: boolean | null,
): boolean | null {
  if (value === false || trend === false) return false;
  if (value === true && trend === true) return true;
  return null;
}
