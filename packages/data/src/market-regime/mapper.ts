/**
 * Maps a yahoo-finance2 daily chart result for the index to the
 * MarketRegimeArtifact committed at public/data/market-regime.json.
 * See docs/specs/market-regime.md.
 *
 * The only subtlety is the trailing bar: Yahoo's daily series includes
 * the in-progress session as a final bar, which must never enter the
 * 200-day average. Detection uses only chart metadata (no timezone
 * library): exchange-local calendar days come from meta.gmtoffset, and
 * the last bar is partial iff it falls on regularMarketTime's day and
 * the session cannot be proven closed. Closure is proven two ways:
 * currentTradingPeriod.regular.end falls on the bar's own exchange day
 * and regularMarketTime has reached it, or regular.end falls on a LATER
 * day — Yahoo rolls currentTradingPeriod forward to the next session
 * once a day ends, so premarket/weekend fetches advertise a session the
 * bar does not belong to (2026-12-29 incident: the first premarket
 * refresh compared Monday's last trade against Tuesday's session end
 * and wrongly demoted Monday's close). Missing or stale session-end
 * metadata degrades conservatively: the bar is marked partial, so the
 * signal rests on the prior completed close.
 */

import type { MarketRegimeArtifact, MarketRegimeClose } from "@stockrank/core";
import { MARKET_REGIME_SCHEMA_VERSION } from "@stockrank/core";

/** Structural subset of yahoo-finance2's ChartResultObject we consume —
 * duck-typed so tests build fixtures without the library. */
export type RegimeChartResult = {
  quotes?: Array<{ date: Date; close: number | null | undefined }>;
  meta: {
    regularMarketPrice?: number;
    regularMarketTime?: Date;
    /** Exchange UTC offset in seconds (e.g. −18000 for EST). */
    gmtoffset?: number;
    currentTradingPeriod?: { regular?: { end?: Date } };
  };
};

/** Number of completed closes kept in the artifact — comfortably more
 * than the 200-day lookback (≈ 300 trading days ≈ 14 months). */
export const MARKET_REGIME_ARTIFACT_BARS = 300;

/** Exchange-local YYYY-MM-DD for an instant, given the UTC offset. */
function exchangeDate(d: Date, gmtoffsetSec: number): string {
  return new Date((d.getTime() / 1000 + gmtoffsetSec) * 1000)
    .toISOString()
    .slice(0, 10);
}

export function mapChartToMarketRegimeArtifact(
  chart: RegimeChartResult,
  symbol: string,
  retrievedAt: Date,
  options: { maxBars?: number } = {},
): MarketRegimeArtifact {
  const maxBars = options.maxBars ?? MARKET_REGIME_ARTIFACT_BARS;
  const gmtoffset = chart.meta.gmtoffset ?? 0;

  // Valid bars → exchange-local dates, ascending, deduped (later wins).
  const byDate = new Map<string, MarketRegimeClose>();
  const bars = (chart.quotes ?? [])
    .filter(
      (q): q is { date: Date; close: number } =>
        q.close !== null &&
        q.close !== undefined &&
        Number.isFinite(q.close) &&
        q.date instanceof Date,
    )
    .sort((a, b) => a.date.getTime() - b.date.getTime());
  for (const q of bars) {
    const date = exchangeDate(q.date, gmtoffset);
    byDate.set(date, { date, close: q.close });
  }
  const closes = [...byDate.values()];

  // Trailing in-progress bar: on regularMarketTime's exchange day and
  // the session hasn't closed (or we can't prove it has).
  const last = closes[closes.length - 1];
  const marketTime = chart.meta.regularMarketTime;
  if (last && marketTime instanceof Date) {
    const sameDay = exchangeDate(marketTime, gmtoffset) === last.date;
    if (sameDay) {
      const regularEnd = chart.meta.currentTradingPeriod?.regular?.end;
      let sessionClosed = false;
      if (regularEnd instanceof Date) {
        const endDay = exchangeDate(regularEnd, gmtoffset);
        if (endDay > last.date) {
          // The advertised trading period already belongs to a later
          // session (premarket/weekend fetch): the bar's session is over.
          sessionClosed = true;
        } else if (endDay === last.date) {
          sessionClosed = marketTime.getTime() >= regularEnd.getTime();
        }
        // endDay < last.date: metadata predates the bar — unprovable.
      }
      if (!sessionClosed) last.complete = false;
    }
  }

  // Keep the most recent maxBars completed closes; a trailing partial
  // bar rides along without consuming a slot (it is display metadata,
  // never signal input).
  const completed = closes.filter((c) => c.complete !== false);
  const partialTail =
    last && last.complete === false ? [last] : ([] as MarketRegimeClose[]);
  const kept = [...completed.slice(-maxBars), ...partialTail];

  return {
    schemaVersion: MARKET_REGIME_SCHEMA_VERSION,
    symbol,
    retrievedAt: retrievedAt.toISOString(),
    currentPrice: chart.meta.regularMarketPrice ?? null,
    currentPriceTime:
      marketTime instanceof Date ? marketTime.toISOString() : null,
    closes: kept,
  };
}
