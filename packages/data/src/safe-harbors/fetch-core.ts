/**
 * Fetches the safe-harbors artifact: ~180 calendar days of ADJUSTED
 * daily closes for each trusted harbor fund (SAFE_HARBOR_FUNDS), from
 * which the trailing ~3-month realized yield is computed
 * (computeTrailingYieldPct). Adjusted closes fold monthly
 * distributions back in, so distributors (BIL/SGOV/CLIP/USFR/TFLO)
 * and price-accruers (BOXX) produce comparable figures. Per-fund
 * failures degrade to a null yield for that fund only — the page
 * renders an em-dash and the other rows stand. The chart call is
 * injectable so tests run without the network.
 *
 * The trailing in-progress session bar is NOT filtered here: a
 * partial day of bill-fund drift moves the annualized figure in the
 * 4th decimal, far below display precision.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import YahooFinance from "yahoo-finance2";
import type {
  SafeHarborBar,
  SafeHarborFundEntry,
  SafeHarborsArtifact,
} from "@stockrank/core";
import {
  SAFE_HARBOR_FUNDS,
  SAFE_HARBORS_SCHEMA_VERSION,
  computeTrailingYieldPct,
} from "@stockrank/core";
import { retryYahoo } from "../yahoo/retry.js";

/** Calendar days of daily bars to request (~124 trading days, safely
 * past the 64-close target window). */
export const SAFE_HARBORS_FETCH_CALENDAR_DAYS = 180;

export type HarborChartResult = {
  quotes: Array<{
    date: Date;
    close: number | null;
    adjclose?: number | null;
  }>;
};

export type HarborChartFn = (
  symbol: string,
  options: { period1: Date; interval: "1d" },
) => Promise<HarborChartResult>;

const defaultChart: HarborChartFn = async (symbol, options) => {
  const yahooFinance = new YahooFinance({ suppressNotices: ["yahooSurvey"] });
  return retryYahoo(
    () => yahooFinance.chart(symbol, options) as Promise<HarborChartResult>,
    {
      onRetry: (attempt, err) => {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(
          `  retry ${symbol} safe-harbors chart attempt ${attempt} failed: ${msg.slice(0, 140)}`,
        );
      },
    },
  );
};

/** Daily bars stamp at the session open, so the UTC date equals the
 * exchange date for US funds — no gmtoffset juggling needed for a
 * span-based yield. */
export function mapQuotesToBars(result: HarborChartResult): SafeHarborBar[] {
  return result.quotes
    .map((q) => ({
      date: q.date.toISOString().slice(0, 10),
      adjClose: q.adjclose ?? q.close ?? Number.NaN,
    }))
    .filter((b) => Number.isFinite(b.adjClose) && b.adjClose > 0);
}

export async function fetchSafeHarborsArtifact(
  deps: { chart?: HarborChartFn; now?: () => Date } = {},
): Promise<SafeHarborsArtifact> {
  const chart = deps.chart ?? defaultChart;
  const now = deps.now ? deps.now() : new Date();
  const period1 = new Date(
    now.getTime() - SAFE_HARBORS_FETCH_CALENDAR_DAYS * 86400000,
  );

  const funds: SafeHarborFundEntry[] = [];
  for (const fund of SAFE_HARBOR_FUNDS) {
    let entry: SafeHarborFundEntry = {
      symbol: fund.symbol,
      yieldPct: null,
      windowStart: null,
      windowEnd: null,
    };
    try {
      const result = await chart(fund.symbol, { period1, interval: "1d" });
      const computed = computeTrailingYieldPct(mapQuotesToBars(result));
      if (computed) {
        entry = { symbol: fund.symbol, ...computed };
      }
    } catch (err) {
      console.error(
        `safe-harbors: ${fund.symbol} fetch failed (fund degraded to no-yield): ` +
          `${err instanceof Error ? err.message : err}`,
      );
    }
    funds.push(entry);
  }

  return {
    schemaVersion: SAFE_HARBORS_SCHEMA_VERSION,
    retrievedAt: now.toISOString(),
    funds,
  };
}

export function writeSafeHarborsArtifact(
  artifact: SafeHarborsArtifact,
  outPath: string,
): void {
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(artifact), "utf8");
}
