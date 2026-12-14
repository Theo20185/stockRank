/**
 * Fetches the market-regime artifact: ~500 calendar days (≈ 345
 * trading days, safely past the ~300-bar target for a 200-day average)
 * of ^GSPC daily closes plus the latest quote, via the same
 * yahoo-finance2 client + retry policy the ingest uses. The chart call
 * is injectable so tests run without the network.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import YahooFinance from "yahoo-finance2";
import type { MarketRegimeArtifact } from "@stockrank/core";
import { MARKET_REGIME_INDEX_SYMBOL } from "@stockrank/core";
import { retryYahoo } from "../yahoo/retry.js";
import {
  mapChartToMarketRegimeArtifact,
  type RegimeChartResult,
} from "./mapper.js";

/** Calendar days of daily bars to request. */
export const MARKET_REGIME_FETCH_CALENDAR_DAYS = 500;

export type RegimeChartFn = (
  symbol: string,
  options: { period1: Date; interval: "1d" },
) => Promise<RegimeChartResult>;

const defaultChart: RegimeChartFn = async (symbol, options) => {
  const yahooFinance = new YahooFinance({ suppressNotices: ["yahooSurvey"] });
  return retryYahoo(
    () => yahooFinance.chart(symbol, options) as Promise<RegimeChartResult>,
    {
      onRetry: (attempt, err) => {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(
          `  retry ${symbol} market-regime chart attempt ${attempt} failed: ${msg.slice(0, 140)}`,
        );
      },
    },
  );
};

export async function fetchMarketRegimeArtifact(
  deps: { chart?: RegimeChartFn; now?: () => Date } = {},
): Promise<MarketRegimeArtifact> {
  const chart = deps.chart ?? defaultChart;
  const now = deps.now ? deps.now() : new Date();
  const period1 = new Date(
    now.getTime() - MARKET_REGIME_FETCH_CALENDAR_DAYS * 86400000,
  );
  const result = await chart(MARKET_REGIME_INDEX_SYMBOL, {
    period1,
    interval: "1d",
  });
  return mapChartToMarketRegimeArtifact(result, MARKET_REGIME_INDEX_SYMBOL, now);
}

export function writeMarketRegimeArtifact(
  artifact: MarketRegimeArtifact,
  outPath: string,
): void {
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(artifact), "utf8");
}
