/**
 * Market-regime trend signal: the 200-day moving-average rule on the
 * S&P 500 index. Risk On when the most recent COMPLETED daily close is
 * strictly above the simple mean of the last 200 completed closes;
 * Risk Off otherwise (ties are off). Display-only — nothing in the
 * ranking / fair-value / options paths consumes this.
 *
 * Pure and framework-free so the same function runs in the ingest CLI
 * (to log the state at fetch time) and in the browser (to render the
 * page from the committed artifact). See docs/specs/market-regime.md.
 */

export const MARKET_REGIME_INDEX_SYMBOL = "^GSPC";
export const MARKET_REGIME_LOOKBACK = 200;
export const MARKET_REGIME_RISK_ON_INSTRUMENT = "SPXL";
export const MARKET_REGIME_RISK_OFF_INSTRUMENT = "BIL";
export const MARKET_REGIME_SCHEMA_VERSION = 1;

export type MarketRegimeClose = {
  /** Exchange-local calendar date, YYYY-MM-DD. */
  date: string;
  close: number;
  /** false marks an in-progress session bar (Yahoo includes today's
   * partial bar in the daily series); such bars never enter the
   * average or set the state. Absent/true = completed close. */
  complete?: boolean;
};

/** Shape of public/data/market-regime.json, written by the ingest side
 * (packages/data/src/market-regime) and read by the web loader. */
export type MarketRegimeArtifact = {
  schemaVersion: number;
  symbol: string;
  /** Fetch wall-clock time (UTC ISO). The page shows it so the
   * snapshot data path's staleness is always visible. */
  retrievedAt: string;
  /** Latest trade price at fetch time (meta.regularMarketPrice). */
  currentPrice: number | null;
  /** Time of that trade (meta.regularMarketTime, UTC ISO). */
  currentPriceTime: string | null;
  /** Chronological daily closes; the trailing entry may be partial. */
  closes: MarketRegimeClose[];
};

export type MarketRegimeSignal =
  | {
      state: "insufficient-data";
      completedCloses: number;
      required: number;
    }
  | {
      state: "risk-on" | "risk-off";
      lastClose: number;
      lastCloseDate: string;
      movingAverage: number;
      /** Signed % distance of lastClose from the moving average. */
      distancePct: number;
    };

/** Signed percentage distance of `value` from `base`. */
export function pctDistance(value: number, base: number): number {
  return ((value - base) / base) * 100;
}

export function computeMarketRegime(
  closes: MarketRegimeClose[],
): MarketRegimeSignal {
  // Completed, finite, positive closes only; order not trusted.
  const usable = closes
    .filter(
      (c) =>
        c.complete !== false && Number.isFinite(c.close) && c.close > 0,
    )
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  // Duplicate dates (re-prints / corrections): keep the later entry.
  const byDate = new Map<string, MarketRegimeClose>();
  for (const c of usable) byDate.set(c.date, c);
  const completed = [...byDate.values()];

  if (completed.length < MARKET_REGIME_LOOKBACK) {
    return {
      state: "insufficient-data",
      completedCloses: completed.length,
      required: MARKET_REGIME_LOOKBACK,
    };
  }

  const window = completed.slice(-MARKET_REGIME_LOOKBACK);
  const movingAverage =
    window.reduce((sum, c) => sum + c.close, 0) / window.length;
  const last = window[window.length - 1]!;

  return {
    state: last.close > movingAverage ? "risk-on" : "risk-off",
    lastClose: last.close,
    lastCloseDate: last.date,
    movingAverage,
    distancePct: pctDistance(last.close, movingAverage),
  };
}
