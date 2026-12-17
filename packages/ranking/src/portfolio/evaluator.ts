/**
 * Portfolio v2 evaluator — handles stock, option, and cash positions.
 *
 * Pure function: caller supplies the portfolio and a live ranked
 * snapshot (used for stock prices + bucket assignment + FV anchors).
 *
 * Per-type evaluations:
 *   - Stock  → mark-to-market P&L, bucket assignment, sell signals
 *   - Option → intrinsic value at current price, P&L-at-expiry
 *              scenarios (current / called / assigned), annualized
 *              yield-on-collateral for shorts, paired-stock awareness
 *   - Cash   → simple-interest accrual from entryDate to snapshot date
 *
 * Pairing: an OptionPosition with `pairedStockId` set is treated as
 * one leg of a covered position (covered call, cash-secured put with
 * collateral, buy-write). The stock side keeps its own evaluation;
 * the option side gains a `pairedStock` reference and a combined
 * yield-at-expiry calc.
 *
 * v2 does NOT fetch live option chain data — option market value
 * uses intrinsic-only (no time premium). For short positions held to
 * expiry that's the relevant figure; for early-close decisions the
 * user needs to consult their broker.
 */

import type {
  CashPosition,
  OptionPosition,
  Portfolio,
  Position,
  StockPosition,
} from "@stockrank/core";
import {
  isCashPosition,
  isOptionPosition,
  isStockPosition,
} from "@stockrank/core";
import { bucketRows, type BucketKey } from "../buckets.js";
import type { RankedRow, RankedSnapshot } from "../types.js";

export type SellSignal =
  | "in-avoid-bucket"
  | "price-at-or-above-fv-median"
  | "price-at-or-above-fv-p75"
  | "composite-below-universe-median";

export type StockEvaluation = {
  kind: "stock";
  position: StockPosition;
  inSnapshot: boolean;
  row: RankedRow | null;
  currentBucket: BucketKey | null;
  currentPrice: number | null;
  /** Best bid at refresh time from snapshot.quote.bid (null when missing). */
  currentBid: number | null;
  /** Best ask at refresh time from snapshot.quote.ask (null when missing). */
  currentAsk: number | null;
  /** sharesOwned × currentPrice (null when not in snapshot). */
  marketValue: number | null;
  /** marketValue − costBasis (null when not in snapshot). */
  unrealizedPnlDollars: number | null;
  /** unrealizedPnl / costBasis × 100 (null when costBasis is 0). */
  unrealizedPnlPct: number | null;
  /**
   * Same as unrealizedPnlDollars but uses snapshot bid instead of
   * close — the price the user could actually sell at. Null when bid
   * is missing.
   */
  bidPnlDollars: number | null;
  /** bidPnl as a fraction of costBasis × 100 (null when costBasis is 0). */
  bidPnlPct: number | null;
  sellSignals: SellSignal[];
};

/** Result of evaluating an option position at a single milestone date. */
export type OptionMilestone = {
  /** Stock-price scenario (current spot, or strike, or 0). */
  scenario: "current-price" | "called-away" | "assigned" | "expires-otm";
  /** Hypothetical stock price at this milestone. */
  hypotheticalPrice: number | null;
  /**
   * Net P&L of the OPTION leg only, in dollars (signed: positive =
   * gain, negative = loss). Excludes the underlying stock leg even
   * for paired positions; the stock side has its own evaluation.
   */
  optionPnl: number;
  /**
   * Combined P&L if a paired stock exists (paired stock realized P&L
   * at the scenario price + option P&L). Null for unpaired options.
   */
  combinedPnl: number | null;
};

export type OptionEvaluation = {
  kind: "option";
  position: OptionPosition;
  /**
   * Current bid on this exact contract (from the per-symbol options
   * JSON chain) at refresh time. Null when no quote is available.
   */
  currentBid: number | null;
  /**
   * Current ask on this exact contract. Null when no quote is available.
   */
  currentAsk: number | null;
  /**
   * Mark-to-market unrealized P&L in signed dollars using the chain
   * quote:
   *   - LONG  contracts: (bid × 100 × contracts) − premium
   *   - SHORT contracts: premium − (ask × 100 × |contracts|)
   * Null when no chain quote is available.
   */
  markToMarketPnlDollars: number | null;
  /**
   * Forward projection of FV anchors + price at the option's
   * expiration date, sourced from the matching ExpirationView in the
   * per-symbol options JSON. Null when projection is unavailable
   * (insufficient samples, no chain data, or no lookup wired).
   */
  projection: import("../options/types.js").ExpirationProjection | null;
  /** Underlying price from the snapshot (null when not in snapshot). */
  underlyingPrice: number | null;
  /** The underlying's ranked row (null when not in snapshot) — lets
   * the UI surface per-stock signals (entry trend/value dots) on
   * option cards without a second lookup path. */
  row: RankedRow | null;
  /** Days from snapshot date to expiration. Negative when expired. */
  daysToExpiration: number;
  isExpired: boolean;
  /** Net cash at entry — long: -premium (paid); short: +premium (received). */
  cashAtEntry: number;
  /**
   * Intrinsic value per share at the current spot. Multiply by
   * 100 × |contracts| for total intrinsic dollar value of the position.
   */
  intrinsicPerShare: number | null;
  /**
   * Total intrinsic dollar value (intrinsicPerShare × 100 × |contracts|).
   * For shorts this is the dollar AMOUNT the user would pay to close
   * (cost to buy back). For longs it's the dollar amount the position
   * is worth.
   */
  intrinsicDollars: number | null;
  /**
   * Annualized yield on premium, computed for short options where the
   * "capital tied up" is unambiguous:
   *   - Covered call (paired short call): premium / pairedStock.costBasis
   *     × 365 / contractLifeDays
   *   - Cash-secured put (unpaired short put): premium / (strike × 100
   *     × |contracts|) × 365 / contractLifeDays
   *
   * `contractLifeDays` = expiration − entryDate. Anchored to entry so
   * the headline annualized number is stable across snapshots — using
   * remaining DTE instead inflates the number every day as expiration
   * approaches, which misrepresents the trade's actual yield.
   *
   * Null for long options (no collateral concept) and for trades that
   * already expired by entry (contractLifeDays ≤ 0).
   */
  annualizedPremiumYield: number | null;
  /** True when the option references a paired stock position by id. */
  paired: boolean;
  pairedStock: StockPosition | null;
  /**
   * In-the-money status at the snapshot underlying price.
   *   - call ITM when underlying > strike
   *   - put  ITM when underlying < strike
   * Same definition for long and short — only the user's emotional
   * reaction differs (short ITM = assignment / call-away risk).
   * Null when no underlying price is available.
   */
  isInTheMoney: boolean | null;
  /**
   * True when the option expires within 21 days (3 weeks) AND hasn't
   * already expired. Useful as a "this needs attention soon" cue —
   * gamma steepens, premium decay accelerates, decisions need to
   * happen. Threshold matches the standard 21-DTE convention.
   */
  isNearExpiration: boolean;
  /** Milestone scenarios for end-of-expiry decision-making. */
  milestones: OptionMilestone[];
};

/** DTE threshold below which an option is flagged as "nearing expiration". */
export const NEAR_EXPIRATION_DAYS = 21;

export type CashEvaluation = {
  kind: "cash";
  position: CashPosition;
  /** Days from entryDate to snapshot date (clamped at 0). */
  daysHeld: number;
  /** Simple interest: amount × yield% / 100 × daysHeld / 365. */
  accruedInterest: number;
  /** amount + accruedInterest. */
  currentValue: number;
};

export type PositionEvaluation =
  | StockEvaluation
  | OptionEvaluation
  | CashEvaluation;

export type PortfolioSummary = {
  totalPositions: number;
  stockPositions: number;
  optionPositions: number;
  cashPositions: number;
  /** Stock positions whose symbol is in the snapshot. */
  stocksInSnapshot: number;
  /** Stock positions that landed in the Avoid bucket. */
  positionsInAvoid: number;
  /** Stock positions with at least one sell signal firing. */
  positionsWithSellSignal: number;
  /**
   * Total market value across all positions:
   *   - stocks: marketValue (when in snapshot, else costBasis fallback)
   *   - options: signed intrinsic value (long → +intrinsic, short → -intrinsic to close)
   *   - cash: currentValue (amount + accrued interest)
   */
  totalMarketValue: number;
  /** Sum of stock unrealized P&L (excludes options + cash interest). */
  aggregateStockPnlDollars: number;
  /** Sum of cash positions' accrued interest. */
  aggregateAccruedInterest: number;
};

export type PortfolioEvaluation = {
  generatedAt: string;
  portfolioUpdatedAt: string;
  positions: PositionEvaluation[];
  summary: PortfolioSummary;
};

const MS_PER_DAY = 86_400_000;

function daysBetween(fromIso: string, toIso: string): number {
  const from = Date.parse(fromIso);
  const to = Date.parse(toIso);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 0;
  return Math.round((to - from) / MS_PER_DAY);
}

/* ─── Stock evaluation ─────────────────────────────────────────── */

function evaluateStock(
  position: StockPosition,
  snapshot: RankedSnapshot,
  bucketBySymbol: Map<string, BucketKey>,
  rowsBySymbol: Map<string, RankedRow>,
  universeMedian: number,
): StockEvaluation {
  const row = rowsBySymbol.get(position.symbol) ?? null;
  const currentBucket = bucketBySymbol.get(position.symbol) ?? null;
  const currentPrice = row?.price ?? null;
  const currentBid = row?.bid ?? null;
  const currentAsk = row?.ask ?? null;
  const marketValue =
    currentPrice !== null ? currentPrice * position.shares : null;
  const unrealizedPnlDollars =
    marketValue !== null ? marketValue - position.costBasis : null;
  const unrealizedPnlPct =
    unrealizedPnlDollars !== null && position.costBasis > 0
      ? (unrealizedPnlDollars / position.costBasis) * 100
      : null;
  const bidPnlDollars =
    currentBid !== null ? currentBid * position.shares - position.costBasis : null;
  const bidPnlPct =
    bidPnlDollars !== null && position.costBasis > 0
      ? (bidPnlDollars / position.costBasis) * 100
      : null;

  const signals: SellSignal[] = [];
  if (currentBucket === "avoid") signals.push("in-avoid-bucket");
  if (row?.fairValue?.range && currentPrice !== null) {
    if (currentPrice >= row.fairValue.range.p75) {
      signals.push("price-at-or-above-fv-p75");
    } else if (currentPrice >= row.fairValue.range.median) {
      signals.push("price-at-or-above-fv-median");
    }
  }
  if (
    row !== null &&
    row.composite > 0 &&
    universeMedian > 0 &&
    row.composite < universeMedian &&
    currentBucket !== "avoid"
  ) {
    signals.push("composite-below-universe-median");
  }

  return {
    kind: "stock",
    position,
    inSnapshot: row !== null,
    row,
    currentBucket,
    currentPrice,
    currentBid,
    currentAsk,
    marketValue,
    unrealizedPnlDollars,
    unrealizedPnlPct,
    bidPnlDollars,
    bidPnlPct,
    sellSignals: signals,
  };
}

/* ─── Option evaluation ────────────────────────────────────────── */

/** Per-share intrinsic value of an option at a given spot price. */
function intrinsicPerShare(
  optionType: OptionPosition["optionType"],
  strike: number,
  spot: number,
): number {
  if (optionType === "call") return Math.max(0, spot - strike);
  return Math.max(0, strike - spot);
}

/**
 * Option leg P&L (signed dollars) at a hypothetical stock price.
 *
 *   long  call: intrinsic × 100 × contracts − premium
 *   short call: premium − intrinsic × 100 × |contracts|
 *   long  put:  intrinsic × 100 × contracts − premium
 *   short put:  premium − intrinsic × 100 × |contracts|
 */
function optionLegPnlAtPrice(opt: OptionPosition, spot: number): number {
  const intrinsic = intrinsicPerShare(opt.optionType, opt.strike, spot);
  const totalIntrinsic = intrinsic * 100 * Math.abs(opt.contracts);
  const isLong = opt.contracts > 0;
  return isLong ? totalIntrinsic - opt.premium : opt.premium - totalIntrinsic;
}

/** Stock-leg realized P&L if the stock is sold at scenarioPrice. */
function stockLegPnl(stock: StockPosition, scenarioPrice: number): number {
  return scenarioPrice * stock.shares - stock.costBasis;
}

function buildMilestones(
  opt: OptionPosition,
  underlyingPrice: number | null,
  pairedStock: StockPosition | null,
): OptionMilestone[] {
  const out: OptionMilestone[] = [];

  // Scenario 1: stock stays at current spot.
  if (underlyingPrice !== null) {
    const optionPnl = optionLegPnlAtPrice(opt, underlyingPrice);
    const combinedPnl = pairedStock
      ? optionPnl + stockLegPnl(pairedStock, underlyingPrice)
      : null;
    out.push({
      scenario: "current-price",
      hypotheticalPrice: underlyingPrice,
      optionPnl,
      combinedPnl,
    });
  }

  // Scenario 2: assigned / called away at strike.
  if (opt.contracts < 0) {
    // Short option — at-strike scenario is the boundary case where the
    // option expires ATM. Useful as a reference point even when the
    // current price isn't there yet.
    const isShortCall = opt.optionType === "call";
    const optionPnl = optionLegPnlAtPrice(opt, opt.strike);
    let combinedPnl: number | null = null;
    if (pairedStock && isShortCall) {
      // Covered call: stock called away at strike.
      combinedPnl = optionPnl + stockLegPnl(pairedStock, opt.strike);
    }
    out.push({
      scenario: isShortCall ? "called-away" : "assigned",
      hypotheticalPrice: opt.strike,
      optionPnl,
      combinedPnl,
    });
  }

  // Scenario 3: option expires worthless (OTM).
  // For shorts → keep premium; for longs → lose premium.
  // Hypothetical price for OTM:
  //   long/short call: any price ≤ strike → 0 intrinsic; use strike − 1
  //   long/short put:  any price ≥ strike → 0 intrinsic; use strike + 1
  if (opt.contracts !== 0) {
    const otmPrice = opt.optionType === "call" ? Math.max(0, opt.strike - 1) : opt.strike + 1;
    const optionPnl = optionLegPnlAtPrice(opt, otmPrice);
    const combinedPnl = pairedStock
      ? optionPnl + stockLegPnl(pairedStock, otmPrice)
      : null;
    out.push({
      scenario: "expires-otm",
      hypotheticalPrice: otmPrice,
      optionPnl,
      combinedPnl,
    });
  }

  return out;
}

function annualizedPremiumYield(
  opt: OptionPosition,
  pairedStock: StockPosition | null,
): number | null {
  if (opt.contracts >= 0) return null; // longs have no collateral concept
  // Anchor to entry-to-expiration, NOT snapshot-to-expiration. The
  // contract life is fixed once the trade opens; using remaining DTE
  // would inflate the annualized number as expiration approaches.
  const contractLifeDays = daysBetween(opt.entryDate, opt.expiration);
  if (contractLifeDays <= 0) return null; // entered after expiration — bogus
  let collateral: number;
  if (opt.optionType === "call") {
    if (!pairedStock) return null; // naked call — no defined collateral here
    collateral = pairedStock.costBasis;
  } else {
    // Cash-secured put — collateral = strike × 100 × contracts
    collateral = opt.strike * 100 * Math.abs(opt.contracts);
  }
  if (collateral <= 0) return null;
  return (opt.premium / collateral) * (365 / contractLifeDays) * 100;
}

function evaluateOption(
  position: OptionPosition,
  snapshot: RankedSnapshot,
  rowsBySymbol: Map<string, RankedRow>,
  stockById: Map<string, StockPosition>,
  optionQuoteLookup: OptionQuoteLookup | undefined,
): OptionEvaluation {
  const row = rowsBySymbol.get(position.symbol) ?? null;
  const underlyingPrice = row?.price ?? null;
  const daysToExpiration = daysBetween(snapshot.snapshotDate, position.expiration);
  const isExpired = daysToExpiration < 0;
  const cashAtEntry = position.contracts > 0 ? -position.premium : position.premium;
  const intrinsicPS =
    underlyingPrice !== null
      ? intrinsicPerShare(position.optionType, position.strike, underlyingPrice)
      : null;
  const intrinsicDollars =
    intrinsicPS !== null
      ? intrinsicPS * 100 * Math.abs(position.contracts)
      : null;
  const pairedStock = position.pairedStockId
    ? stockById.get(position.pairedStockId) ?? null
    : null;
  const yieldPct = annualizedPremiumYield(position, pairedStock);
  const milestones = buildMilestones(position, underlyingPrice, pairedStock);
  const isInTheMoney = intrinsicPS === null ? null : intrinsicPS > 0;
  // Near-expiration is only meaningful when the option is still alive.
  // Expired contracts get isNearExpiration=false — they belong to
  // a separate "expired" state surfaced by isExpired.
  const isNearExpiration =
    !isExpired && daysToExpiration <= NEAR_EXPIRATION_DAYS;

  // Refresh-time chain quote + projection for this exact contract
  // (when supplied). Projection is attached as-is so the UI can show
  // "projected FV / price at expiry" alongside the existing intrinsic
  // and bid-based P&L numbers.
  const quote = optionQuoteLookup?.(position) ?? null;
  const currentBid = quote?.bid ?? null;
  const currentAsk = quote?.ask ?? null;
  const projection = quote?.projection ?? null;
  // Mark-to-market dollars:
  //   LONG  contracts > 0: (bid × 100 × contracts) − premium
  //   SHORT contracts < 0: premium − (ask × 100 × |contracts|)
  // premium is the absolute dollar amount at entry (per the core type).
  let markToMarketPnlDollars: number | null = null;
  if (position.contracts > 0 && currentBid !== null) {
    markToMarketPnlDollars =
      currentBid * 100 * position.contracts - position.premium;
  } else if (position.contracts < 0 && currentAsk !== null) {
    markToMarketPnlDollars =
      position.premium - currentAsk * 100 * Math.abs(position.contracts);
  }

  return {
    kind: "option",
    position,
    currentBid,
    currentAsk,
    markToMarketPnlDollars,
    projection,
    underlyingPrice,
    row,
    daysToExpiration,
    isExpired,
    cashAtEntry,
    intrinsicPerShare: intrinsicPS,
    intrinsicDollars,
    annualizedPremiumYield: yieldPct,
    paired: pairedStock !== null,
    pairedStock,
    isInTheMoney,
    isNearExpiration,
    milestones,
  };
}

/* ─── Cash evaluation ──────────────────────────────────────────── */

function evaluateCash(
  position: CashPosition,
  snapshot: RankedSnapshot,
): CashEvaluation {
  const daysHeld = Math.max(0, daysBetween(position.entryDate, snapshot.snapshotDate));
  const accruedInterest =
    (position.amount * (position.yieldPct / 100) * daysHeld) / 365;
  return {
    kind: "cash",
    position,
    daysHeld,
    accruedInterest,
    currentValue: position.amount + accruedInterest,
  };
}

/* ─── Top-level orchestration ──────────────────────────────────── */

/**
 * Lookup function returning the current bid/ask + forward projection
 * for a single user-held option contract. The caller composes this
 * from the per-symbol options JSON (each ExpirationView has a
 * `chain.calls[]` / `chain.puts[]` mirror of the provider's response
 * plus a `projection` field).
 *
 * Return null (or a record with null fields) when no quote is
 * available — the contract evaluation still proceeds with intrinsic-
 * only math; just markToMarketPnl + projection fall through to null.
 *
 * The `projection` field is optional on the result so callers that
 * haven't wired projection lookup yet stay source-compatible.
 */
export type OptionQuoteLookup = (
  position: OptionPosition,
) =>
  | {
      bid: number | null;
      ask: number | null;
      projection?: import("../options/types.js").ExpirationProjection | null;
    }
  | null;

export type EvaluatePortfolioOptions = {
  /** Per-contract live bid/ask lookup. Wire to the loaded options JSONs. */
  optionQuoteLookup?: OptionQuoteLookup;
};

export function evaluatePortfolio(
  portfolio: Portfolio,
  snapshot: RankedSnapshot,
  options: EvaluatePortfolioOptions = {},
): PortfolioEvaluation {
  const allRows: RankedRow[] = [...snapshot.rows, ...snapshot.ineligibleRows];
  const rowsBySymbol = new Map(allRows.map((r) => [r.symbol, r]));

  const buckets = bucketRows(snapshot.rows);
  const bucketBySymbol = new Map<string, BucketKey>();
  for (const k of Object.keys(buckets) as BucketKey[]) {
    for (const row of buckets[k]) bucketBySymbol.set(row.symbol, k);
  }
  for (const row of snapshot.ineligibleRows) {
    bucketBySymbol.set(row.symbol, "avoid");
  }

  const eligibleComposites = snapshot.rows
    .filter((r) => r.composite > 0)
    .map((r) => r.composite)
    .sort((a, b) => a - b);
  const universeMedian =
    eligibleComposites.length > 0
      ? eligibleComposites[Math.floor(eligibleComposites.length / 2)]!
      : 0;

  // Build a lookup for stocks (used to resolve option pairings).
  const stockById = new Map<string, StockPosition>();
  for (const p of portfolio.positions) {
    if (isStockPosition(p)) stockById.set(p.id, p);
  }

  const positions: PositionEvaluation[] = portfolio.positions.map((p): PositionEvaluation => {
    if (isStockPosition(p)) {
      return evaluateStock(p, snapshot, bucketBySymbol, rowsBySymbol, universeMedian);
    }
    if (isOptionPosition(p)) {
      return evaluateOption(p, snapshot, rowsBySymbol, stockById, options.optionQuoteLookup);
    }
    if (isCashPosition(p)) {
      return evaluateCash(p, snapshot);
    }
    // Exhaustive — discriminated union should make this unreachable.
    throw new Error(`Unknown position kind: ${(p as Position).kind}`);
  });

  // Build summary.
  let stockPositions = 0;
  let optionPositions = 0;
  let cashPositions = 0;
  let stocksInSnapshot = 0;
  let positionsInAvoid = 0;
  let positionsWithSellSignal = 0;
  let totalMarketValue = 0;
  let aggregateStockPnlDollars = 0;
  let aggregateAccruedInterest = 0;

  for (const e of positions) {
    if (e.kind === "stock") {
      stockPositions += 1;
      if (e.inSnapshot) stocksInSnapshot += 1;
      if (e.currentBucket === "avoid") positionsInAvoid += 1;
      if (e.sellSignals.length > 0) positionsWithSellSignal += 1;
      totalMarketValue += e.marketValue ?? e.position.costBasis;
      if (e.unrealizedPnlDollars !== null) {
        aggregateStockPnlDollars += e.unrealizedPnlDollars;
      }
    } else if (e.kind === "option") {
      optionPositions += 1;
      // Add the OPTION leg's mark-to-market: long → +intrinsic value;
      // short → -intrinsic (cost to close). When intrinsic isn't
      // available (no underlying price), skip the contribution.
      if (e.intrinsicDollars !== null) {
        const sign = e.position.contracts > 0 ? 1 : -1;
        totalMarketValue += sign * e.intrinsicDollars;
      }
    } else {
      cashPositions += 1;
      totalMarketValue += e.currentValue;
      aggregateAccruedInterest += e.accruedInterest;
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    portfolioUpdatedAt: portfolio.updatedAt,
    positions,
    summary: {
      totalPositions: portfolio.positions.length,
      stockPositions,
      optionPositions,
      cashPositions,
      stocksInSnapshot,
      positionsInAvoid,
      positionsWithSellSignal,
      totalMarketValue,
      aggregateStockPnlDollars,
      aggregateAccruedInterest,
    },
  };
}

export const SELL_SIGNAL_LABELS: Record<SellSignal, string> = {
  "in-avoid-bucket":
    "Composite dropped to Avoid bucket — engine's strongest exit signal",
  "price-at-or-above-fv-median":
    "Price reached the FV-median anchor — value thesis played out at the central estimate",
  "price-at-or-above-fv-p75":
    "Price exceeded the FV-p75 anchor — fully priced; high-conviction exit",
  "composite-below-universe-median":
    "Composite below universe median — no longer a top idea",
};

export const MILESTONE_LABELS: Record<OptionMilestone["scenario"], string> = {
  "current-price": "If price stays here",
  "called-away": "If called away (price ≥ strike at expiry)",
  assigned: "If assigned (price ≤ strike at expiry)",
  "expires-otm": "If expires worthless (OTM)",
};
