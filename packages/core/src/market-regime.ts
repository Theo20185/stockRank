/**
 * Market-regime trend signal: the 200-day moving-average rule on the
 * S&P 500 index with a ±0.5% hysteresis band (v2, 2026-12-29 — the
 * sole robust passer of the pre-registered variant backtest,
 * docs/backtest-regime-variants-2026-12-29.md). The state machine over
 * COMPLETED daily closes flips Risk On when a close breaks strictly
 * above the 200-close mean × 1.005, flips Risk Off strictly below
 * × 0.995, and holds its state inside the band (ties hold). The replay
 * is seeded Risk Off at the first full window. Display-only — nothing
 * in the ranking / fair-value paths consumes this.
 *
 * Pure and framework-free so the same function runs in the ingest CLI
 * (to log the state at fetch time) and in the browser (to render the
 * page from the committed artifact). See docs/specs/market-regime.md.
 */

export const MARKET_REGIME_INDEX_SYMBOL = "^GSPC";
export const MARKET_REGIME_LOOKBACK = 200;
/** Hysteresis half-width around the moving average (0.005 = ±0.5%). */
export const MARKET_REGIME_BAND = 0.005;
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
      /** A NEXT completed close strictly above this flips/keeps Risk
       * On. Exact: solves close > mean × (1+band) with the incoming
       * close itself inside the 200-close window. */
      entryClose: number;
      /** A NEXT completed close strictly below this flips/keeps Risk
       * Off (same windowing). */
      exitClose: number;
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

  // Replay the hysteresis state machine over every bar with a full
  // window, seeded Risk Off: in-band bars hold the prior state, so the
  // current state depends on the path, not just the latest close.
  const L = MARKET_REGIME_LOOKBACK;
  let windowSum = 0;
  for (let i = 0; i < L; i++) windowSum += completed[i]!.close;
  let riskOn = false;
  let movingAverage = windowSum / L;
  for (let t = L - 1; ; t++) {
    movingAverage = windowSum / L;
    const close = completed[t]!.close;
    if (close > movingAverage * (1 + MARKET_REGIME_BAND)) riskOn = true;
    else if (close < movingAverage * (1 - MARKET_REGIME_BAND)) riskOn = false;
    if (t + 1 >= completed.length) break;
    windowSum += completed[t + 1]!.close - completed[t - L + 1]!.close;
  }

  const last = completed[completed.length - 1]!;
  // Flip levels for the NEXT completed close: it both joins the window
  // (displacing the oldest member) and is the close compared, so solve
  // close ≷ ((S + close) / L) × (1 ± band) for close, where S is the
  // sum of the latest L−1 completed closes.
  const tailSum = windowSum - completed[completed.length - L]!.close;
  const entryFactor = 1 + MARKET_REGIME_BAND;
  const exitFactor = 1 - MARKET_REGIME_BAND;

  return {
    state: riskOn ? "risk-on" : "risk-off",
    lastClose: last.close,
    lastCloseDate: last.date,
    movingAverage,
    distancePct: pctDistance(last.close, movingAverage),
    entryClose: (entryFactor * tailSum) / (L - entryFactor),
    exitClose: (exitFactor * tailSum) / (L - exitFactor),
  };
}
