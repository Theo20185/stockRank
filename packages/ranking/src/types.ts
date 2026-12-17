import type { CompanySnapshot } from "@stockrank/core";

export type CategoryKey =
  | "valuation"
  | "health"
  | "quality"
  | "shareholderReturn"
  | "growth"
  | "momentum";

export type FactorKey =
  // Valuation (lower = better, inverted)
  | "evToEbitda"
  | "priceToFcf"
  | "peRatio"
  | "priceToBook"
  // Health
  | "debtToEbitda"
  | "currentRatio"
  | "interestCoverage"
  // Quality
  | "roic"
  | "accruals"
  // Shareholder Return
  | "dividendYield"
  | "buybackYield"
  | "dividendGrowth5Y"
  | "netIssuance"
  // Growth
  | "revenueGrowth7Y"
  | "epsGrowth7Y"
  // Momentum
  | "momentum12_1"
  // ---- Candidate factors (2026-11-02, harness-gated) ----
  // Computed by factors-candidates.ts for the IC/weight-validation
  // harnesses only; NONE enter the production composite until the
  // frozen adoption rules in ranking.md pass. Normalized variants
  // guard one-time spikes with the same primitives as the FV anchors.
  | "peRatioNormalized"
  | "evToEbitdaNormalized"
  | "interestCoverageNormalized"
  | "debtToEbitdaNormalized"
  | "roicNormalized"
  | "epsGrowth7YNormalized"
  | "grossProfitability"
  | "grossMarginTrend"
  | "residualIncomeVP";

export type CategoryWeights = Record<CategoryKey, number>;

export type FactorContribution = {
  key: FactorKey;
  category: CategoryKey;
  rawValue: number | null;
  percentile: number | null; // 0–100 within cohort
};

export type CategoryScores = Record<CategoryKey, number | null>;

export type RankedRow = {
  symbol: string;
  name: string;
  sector: string;
  industry: string;
  marketCap: number;
  price: number;
  /**
   * Best bid / ask at refresh time. Mirrored from
   * `CompanySnapshot.quote.bid`/`ask`. Both nullable — Yahoo's
   * summaryDetail omits them for illiquid names. Used by the portfolio
   * screen to compute per-holding unrealized P&L without making a
   * live fetch of its own.
   */
  bid: number | null;
  ask: number | null;

  composite: number;
  industryRank: number;
  universeRank: number;
  pctOffYearHigh: number;
  /** Percentage above the trailing-52w low. Companion to
   * pctOffYearHigh; together they bracket the year's range on the
   * stock-detail page. */
  pctAboveYearLow: number;

  categoryScores: CategoryScores;
  factorDetails: FactorContribution[];
  missingFactors: FactorKey[];

  fairValue: import("./fair-value/types.js").FairValue | null;

  /**
   * True when the company's most recent annual shareholders' equity is
   * negative — typically the result of sustained buybacks exceeding
   * cumulative retained earnings (BKNG, MCD, SBUX, MO, KMB). Important
   * because ROIC and P/B both go null or nonsensical in that case, but
   * the company is otherwise healthy: the missing signals are
   * structural, not a data-coverage gap. UI uses this to label the row
   * distinctly from genuine data gaps.
   */
  negativeEquity: boolean;

  /**
   * True when the stock has at least one usable OTM call AND one usable
   * OTM put after the orchestrator's filters. Set to true by `rank()`
   * (which has no options visibility); the web layer overrides it to
   * false based on the loaded options-summary file.
   *
   * As of 2026-04-25 this field is **informational only** — the bucket
   * classifier no longer demotes illiquid-options names. Stocks without
   * an active options market still appear in the Ranked bucket as
   * share-purchase candidates; the OptionsPanel UI hides the
   * cash-secured-put / buy-write / covered-call panels for them.
   */
  optionsLiquid: boolean;

  /**
   * Annual dividend per share (= ttm.dividendYield × price). Used by
   * the trade-comparison module to compute dividend P&L on stock-
   * holding legs. Pre-computed here so consumers don't need to thread
   * the source CompanySnapshot through.
   */
  annualDividend: number;

  /**
   * Trend in fair-value-median over the most recent ~2-year window.
   * Set by the web layer from the loaded fv-trend.json artifact (the
   * ranking pipeline itself has no historical-FV data). When
   * "declining", the bucket classifier demotes the row to Watch — a
   * "deteriorating fundamentals" signal. Defaults to "insufficient_data"
   * when no trend information has been attached. See fv-trend.ts in
   * @stockrank/core for the artifact shape.
   */
  fvTrend: import("@stockrank/core").FvTrend;

  /**
   * Direction of the company's own fundamentals (EPS history + forward
   * EPS), independent of peer-multiple movements. As of 2026-04-25
   * this field is **informational only** — the bucket classifier no
   * longer demotes on fundamentalsDirection. Phase 2B PIT weight-
   * validation (docs/specs/backtest-actions-2026-04-25-phase2.md §1)
   * showed the filter is regime-unstable: -5.36 pp at 3y in
   * pre-COVID. The field stays for UI drill-down visibility.
   */
  fundamentalsDirection: import("./fundamentals.js").FundamentalsDirection;

  /**
   * Per-stock entry trend signal (docs/specs/entry-signals.md): the
   * two standout gates from the 2026-12-16 trend-gate backtest —
   * above the 10-month SMA and within 25% of the 52-week high.
   * Stamped by rank() from the company snapshot (monthlyCloses +
   * quote). Display-only: never read by bucketing, factors, or
   * fair value. Distinct from fvTrend (fair-value band drift).
   */
  trend: import("@stockrank/core").StockTrendSignal;
};

export type RankedSnapshot = {
  snapshotDate: string;
  weights: CategoryWeights;
  universeSize: number;
  excludedCount: number;
  /** Companies that passed the quality floor — fully scored. */
  rows: RankedRow[];
  /**
   * Companies that FAILED the quality floor — surfaced here as stub
   * RankedRows (categoryScores all null, factorDetails empty,
   * composite/rank zero) so the bucket classifier can place them in
   * Avoid alongside other diagnostic-only rows. Keeps every name in
   * the universe visible in exactly one bucket.
   */
  ineligibleRows: RankedRow[];
};

export type RankInput = {
  companies: CompanySnapshot[];
  weights?: Partial<CategoryWeights>;
  snapshotDate: string;
};
