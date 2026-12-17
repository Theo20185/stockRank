import { describe, it, expect } from "vitest";
import type {
  CashPosition,
  OptionPosition,
  Portfolio,
  StockPosition,
} from "@stockrank/core";
import type { RankedRow, RankedSnapshot } from "../types.js";
import { evaluatePortfolio } from "./evaluator.js";
import type { FairValue } from "../fair-value/types.js";

function fv(median: number): FairValue {
  return {
    peerSet: "cohort",
    peerCount: 8,
    anchors: {
      peerMedianPE: median, peerMedianEVEBITDA: median, peerMedianPFCF: median,
      ownHistoricalPE: median, ownHistoricalEVEBITDA: median, ownHistoricalPFCF: median,
      normalizedPE: median, normalizedEVEBITDA: median, normalizedPFCF: median,
    },
    range: { p25: median * 0.8, median, p75: median * 1.2 },
    current: 50,
    upsideToP25Pct: 0,
    upsideToMedianPct: 50,
    confidence: "high",
    ttmTreatment: "ttm",
    ebitdaTreatment: "ttm",
    peerCohortDivergent: false,
  };
}

function makeRow(overrides: Partial<RankedRow> & {
  symbol: string;
  composite: number;
  price: number;
}): RankedRow {
  return {
    name: overrides.symbol,
    sector: "Industrials",
    industry: "Test",
    marketCap: 1e10,
    industryRank: 1,
    universeRank: 1,
    pctOffYearHigh: 5,
    pctAboveYearLow: 5,
    categoryScores: {
      valuation: 0.5, health: 0.5, quality: 0.5,
      shareholderReturn: 0.5, growth: 0.5, momentum: 0,
    },
    factorDetails: [],
    missingFactors: [],
    fairValue: null,
    negativeEquity: false,
    optionsLiquid: true,
    annualDividend: 0,
    fvTrend: "insufficient_data",
    fundamentalsDirection: "insufficient_data",
    ...overrides,
  } as RankedRow;
}

function snapshot(rows: RankedRow[], snapshotDate = "2026-04-26"): RankedSnapshot {
  return {
    snapshotDate,
    weights: {
      valuation: 0.5, health: 0.2, quality: 0.1,
      shareholderReturn: 0.1, growth: 0.1, momentum: 0,
    },
    universeSize: rows.length,
    excludedCount: 0,
    rows,
    ineligibleRows: [],
  };
}

function stock(o: Partial<StockPosition> & { symbol: string; shares: number; costBasis: number }): StockPosition {
  return {
    kind: "stock",
    id: o.id ?? `stk_${o.symbol}`,
    entryDate: o.entryDate ?? "2025-01-01",
    notes: o.notes,
    symbol: o.symbol,
    shares: o.shares,
    costBasis: o.costBasis,
  };
}

function option(o: Partial<OptionPosition> & {
  symbol: string;
  optionType: "call" | "put";
  contracts: number;
  strike: number;
  expiration: string;
  premium: number;
}): OptionPosition {
  return {
    kind: "option",
    id: o.id ?? `opt_${o.symbol}_${o.optionType}_${o.strike}`,
    entryDate: o.entryDate ?? "2026-01-15",
    notes: o.notes,
    symbol: o.symbol,
    optionType: o.optionType,
    contracts: o.contracts,
    strike: o.strike,
    expiration: o.expiration,
    premium: o.premium,
    pairedStockId: o.pairedStockId,
  };
}

function cash(o: Partial<CashPosition> & { symbol: string; amount: number; yieldPct: number }): CashPosition {
  return {
    kind: "cash",
    id: o.id ?? `cash_${o.symbol}`,
    entryDate: o.entryDate ?? "2026-01-01",
    notes: o.notes,
    symbol: o.symbol,
    amount: o.amount,
    yieldPct: o.yieldPct,
  };
}

describe("evaluatePortfolio — stock positions", () => {
  it("computes mark-to-market P&L from costBasis (not entryPrice)", () => {
    const portfolio: Portfolio = {
      updatedAt: "2026-04-26T00:00:00Z",
      positions: [stock({ symbol: "ABC", shares: 50, costBasis: 5000 })], // $100/share basis
    };
    const snap = snapshot([makeRow({ symbol: "ABC", composite: 80, price: 130 })]);
    const result = evaluatePortfolio(portfolio, snap);
    const e = result.positions[0]!;
    expect(e.kind).toBe("stock");
    if (e.kind !== "stock") return;
    expect(e.marketValue).toBe(6500); // 130 * 50
    expect(e.unrealizedPnlDollars).toBe(1500); // 6500 - 5000
    expect(e.unrealizedPnlPct).toBe(30);
  });

  it("flags in-avoid-bucket sell signal when held stock falls into bottom decile", () => {
    const rows = [
      ...Array.from({ length: 9 }, (_, i) =>
        makeRow({ symbol: `T${i}`, composite: 90 - i * 2, price: 100, fairValue: fv(150) }),
      ),
      makeRow({ symbol: "ABC", composite: 10, price: 120, fairValue: fv(150) }),
      makeRow({ symbol: "BOTTOM", composite: 5, price: 100, fairValue: fv(150) }),
    ];
    const portfolio: Portfolio = {
      updatedAt: "2026-04-26T00:00:00Z",
      positions: [stock({ symbol: "ABC", shares: 10, costBasis: 1000 })],
    };
    const result = evaluatePortfolio(portfolio, snapshot(rows));
    const e = result.positions[0]!;
    if (e.kind !== "stock") throw new Error("expected stock");
    expect(e.currentBucket).toBe("avoid");
    expect(e.sellSignals).toContain("in-avoid-bucket");
  });

  it("handles missing position gracefully (symbol not in snapshot)", () => {
    const portfolio: Portfolio = {
      updatedAt: "2026-04-26T00:00:00Z",
      positions: [stock({ symbol: "MISSING", shares: 10, costBasis: 1000 })],
    };
    const result = evaluatePortfolio(portfolio, snapshot([]));
    const e = result.positions[0]!;
    if (e.kind !== "stock") throw new Error("expected stock");
    expect(e.inSnapshot).toBe(false);
    expect(e.currentPrice).toBeNull();
    expect(e.marketValue).toBeNull();
    expect(e.unrealizedPnlDollars).toBeNull();
    expect(e.sellSignals).toEqual([]);
  });
});

describe("evaluatePortfolio — option positions", () => {
  const expiration = "2026-06-19";
  const snapshotDate = "2026-04-26"; // 54 days before expiry

  it("long call: cashAtEntry is negative (paid premium); intrinsic at current spot is computed", () => {
    const opt = option({
      symbol: "AAPL",
      optionType: "call",
      contracts: 1,
      strike: 200,
      expiration,
      premium: 350,
    });
    const portfolio: Portfolio = { updatedAt: "2026-04-26T00:00:00Z", positions: [opt] };
    const snap = snapshot(
      [makeRow({ symbol: "AAPL", composite: 70, price: 220 })],
      snapshotDate,
    );
    const result = evaluatePortfolio(portfolio, snap);
    const e = result.positions[0]!;
    if (e.kind !== "option") throw new Error("expected option");
    expect(e.cashAtEntry).toBe(-350);
    expect(e.intrinsicPerShare).toBe(20); // 220 - 200
    expect(e.intrinsicDollars).toBe(2000); // 20 × 100 × 1
    expect(e.daysToExpiration).toBe(54);
    expect(e.isExpired).toBe(false);
    expect(e.annualizedPremiumYield).toBeNull(); // long has no collateral
  });

  it("embeds the underlying's ranked row (null when not in snapshot) for UI signals", () => {
    const opt = option({
      symbol: "AAPL",
      optionType: "put",
      contracts: -1,
      strike: 200,
      expiration,
      premium: 350,
    });
    const portfolio: Portfolio = { updatedAt: "2026-04-26T00:00:00Z", positions: [opt] };
    const snap = snapshot(
      [makeRow({ symbol: "AAPL", composite: 70, price: 220 })],
      snapshotDate,
    );
    const e = evaluatePortfolio(portfolio, snap).positions[0]!;
    if (e.kind !== "option") throw new Error("expected option");
    expect(e.row?.symbol).toBe("AAPL");

    const missing = option({
      symbol: "GONE",
      optionType: "put",
      contracts: -1,
      strike: 50,
      expiration,
      premium: 100,
    });
    const e2 = evaluatePortfolio(
      { updatedAt: "2026-04-26T00:00:00Z", positions: [missing] },
      snap,
    ).positions[0]!;
    if (e2.kind !== "option") throw new Error("expected option");
    expect(e2.row).toBeNull();
  });

  it("short call (covered) annualizes premium yield against paired stock cost basis", () => {
    const stk = stock({ symbol: "AAPL", shares: 100, costBasis: 18000 });
    const opt = option({
      symbol: "AAPL",
      optionType: "call",
      contracts: -1,
      strike: 200,
      expiration,
      premium: 600,
      pairedStockId: stk.id,
    });
    const portfolio: Portfolio = {
      updatedAt: "2026-04-26T00:00:00Z",
      positions: [stk, opt],
    };
    const snap = snapshot(
      [makeRow({ symbol: "AAPL", composite: 70, price: 195 })],
      snapshotDate,
    );
    const result = evaluatePortfolio(portfolio, snap);
    const optEval = result.positions[1]!;
    if (optEval.kind !== "option") throw new Error("expected option");
    expect(optEval.cashAtEntry).toBe(600); // received premium
    expect(optEval.paired).toBe(true);
    expect(optEval.pairedStock?.id).toBe(stk.id);
    // entryDate 2026-01-15 → expiration 2026-06-19 = 155 contract days.
    // Yield: 600 / 18000 × 365 / 155 × 100 ≈ 7.85%
    expect(optEval.annualizedPremiumYield).toBeCloseTo(7.85, 1);
  });

  it("cash-secured short put annualizes premium yield against strike × 100 × |contracts|", () => {
    const opt = option({
      symbol: "AAPL",
      optionType: "put",
      contracts: -2,
      strike: 180,
      expiration,
      premium: 400,
    });
    const portfolio: Portfolio = { updatedAt: "2026-04-26T00:00:00Z", positions: [opt] };
    const snap = snapshot(
      [makeRow({ symbol: "AAPL", composite: 70, price: 195 })],
      snapshotDate,
    );
    const result = evaluatePortfolio(portfolio, snap);
    const e = result.positions[0]!;
    if (e.kind !== "option") throw new Error("expected option");
    // Collateral: 180 × 100 × 2 = 36000
    // entryDate 2026-01-15 → expiration 2026-06-19 = 155 contract days.
    // Yield: 400 / 36000 × 365 / 155 × 100 ≈ 2.617%
    expect(e.annualizedPremiumYield).toBeCloseTo(2.617, 2);
  });

  it("isInTheMoney true when intrinsic > 0 for either direction (short put assignment risk, short call call-away risk, long ITM)", () => {
    const cases: Array<{
      label: string;
      pos: OptionPosition;
      price: number;
      expectItm: boolean;
    }> = [
      {
        label: "short put underlying below strike → assignment risk",
        pos: option({ symbol: "X", optionType: "put", contracts: -1, strike: 100, expiration, premium: 300 }),
        price: 95,
        expectItm: true,
      },
      {
        label: "short put underlying above strike → safe",
        pos: option({ symbol: "X", optionType: "put", contracts: -1, strike: 100, expiration, premium: 300 }),
        price: 105,
        expectItm: false,
      },
      {
        label: "short call underlying above strike → call-away risk",
        pos: option({ symbol: "X", optionType: "call", contracts: -1, strike: 100, expiration, premium: 300 }),
        price: 105,
        expectItm: true,
      },
      {
        label: "long call ITM",
        pos: option({ symbol: "X", optionType: "call", contracts: 1, strike: 100, expiration, premium: 300 }),
        price: 110,
        expectItm: true,
      },
      {
        label: "ATM (strike == underlying) — NOT in-the-money",
        pos: option({ symbol: "X", optionType: "put", contracts: -1, strike: 100, expiration, premium: 300 }),
        price: 100,
        expectItm: false,
      },
    ];
    for (const c of cases) {
      const portfolio: Portfolio = { updatedAt: "2026-04-26T00:00:00Z", positions: [c.pos] };
      const snap = snapshot([makeRow({ symbol: "X", composite: 70, price: c.price })], snapshotDate);
      const e = evaluatePortfolio(portfolio, snap).positions[0]!;
      if (e.kind !== "option") throw new Error("expected option");
      expect(e.isInTheMoney, c.label).toBe(c.expectItm);
    }
  });

  it("isInTheMoney is null when underlying price isn't available in the snapshot", () => {
    const opt = option({ symbol: "ZZZ", optionType: "put", contracts: -1, strike: 100, expiration, premium: 300 });
    const portfolio: Portfolio = { updatedAt: "2026-04-26T00:00:00Z", positions: [opt] };
    // Snapshot has no ZZZ row → underlyingPrice resolves null.
    const snap = snapshot([makeRow({ symbol: "AAPL", composite: 70, price: 195 })], snapshotDate);
    const e = evaluatePortfolio(portfolio, snap).positions[0]!;
    if (e.kind !== "option") throw new Error("expected option");
    expect(e.underlyingPrice).toBeNull();
    expect(e.isInTheMoney).toBeNull();
  });

  it("isNearExpiration true at ≤ 21 days, false beyond, ignores expired", () => {
    // Three positions: 5d, 20d, 22d, 60d, and one expired (-5d).
    const cases: Array<{ exp: string; expectNear: boolean; expectExpired: boolean }> = [
      { exp: "2026-05-01", expectNear: true, expectExpired: false },   // 5 days
      { exp: "2026-05-16", expectNear: true, expectExpired: false },   // 20 days
      { exp: "2026-05-18", expectNear: false, expectExpired: false },  // 22 days
      { exp: "2026-06-25", expectNear: false, expectExpired: false },  // 60 days
      { exp: "2026-04-21", expectNear: false, expectExpired: true },   // -5 days
    ];
    for (const c of cases) {
      const opt = option({
        symbol: "AAPL", optionType: "put", contracts: -1, strike: 200,
        expiration: c.exp, premium: 300,
      });
      const portfolio: Portfolio = { updatedAt: "2026-04-26T00:00:00Z", positions: [opt] };
      const snap = snapshot(
        [makeRow({ symbol: "AAPL", composite: 70, price: 220 })],
        "2026-04-26",
      );
      const e = evaluatePortfolio(portfolio, snap).positions[0]!;
      if (e.kind !== "option") throw new Error("expected option");
      expect(e.isExpired, `exp=${c.exp}`).toBe(c.expectExpired);
      expect(e.isNearExpiration, `exp=${c.exp}`).toBe(c.expectNear);
    }
  });

  it("annualized yield is anchored to entryDate, not snapshot date — stable as expiry approaches", () => {
    // The user-reported bug: annualized yield inflated as the snapshot
    // date crept toward expiration. The denominator was (expiration -
    // snapshotDate) which shrinks every day. Real annualized must be
    // anchored to the trade date: (expiration - entryDate) = the total
    // contract life. That denominator is constant once the position is
    // opened, so the headline annualized number doesn't drift.
    //
    // Setup: entryDate 2026-01-15, expiration 2026-06-19 (155 days
    // total). 400 premium on 36000 collateral → 400/36000 = 1.111%
    // over 155 days → annualized 400/36000 × 365/155 × 100 = 2.617%.
    const opt = option({
      symbol: "AAPL",
      optionType: "put",
      contracts: -2,
      strike: 180,
      expiration: "2026-06-19",
      premium: 400,
      entryDate: "2026-01-15",
    });
    const portfolio: Portfolio = { updatedAt: "2026-04-26T00:00:00Z", positions: [opt] };

    // Same evaluator, three snapshot dates spanning the position life.
    // The annualized yield must be identical at all three — it's a
    // function of the trade contract, not the observation date.
    const snapEarly = snapshot([makeRow({ symbol: "AAPL", composite: 70, price: 195 })], "2026-02-01");
    const snapMid = snapshot([makeRow({ symbol: "AAPL", composite: 70, price: 195 })], "2026-04-26");
    const snapLate = snapshot([makeRow({ symbol: "AAPL", composite: 70, price: 195 })], "2026-06-10");

    const expected = (400 / 36000) * (365 / 155) * 100; // ≈ 2.617%
    for (const snap of [snapEarly, snapMid, snapLate]) {
      const e = evaluatePortfolio(portfolio, snap).positions[0]!;
      if (e.kind !== "option") throw new Error("expected option");
      expect(e.annualizedPremiumYield).toBeCloseTo(expected, 3);
    }
  });

  it("expired option flagged with isExpired=true and null yield", () => {
    const opt = option({
      symbol: "AAPL",
      optionType: "call",
      contracts: -1,
      strike: 200,
      expiration: "2026-04-01", // before snapshotDate
      premium: 300,
    });
    const portfolio: Portfolio = { updatedAt: "2026-04-26T00:00:00Z", positions: [opt] };
    const snap = snapshot(
      [makeRow({ symbol: "AAPL", composite: 70, price: 195 })],
      "2026-04-26",
    );
    const result = evaluatePortfolio(portfolio, snap);
    const e = result.positions[0]!;
    if (e.kind !== "option") throw new Error("expected option");
    expect(e.isExpired).toBe(true);
    expect(e.daysToExpiration).toBeLessThan(0);
    expect(e.annualizedPremiumYield).toBeNull();
  });

  it("milestones: long call OTM at expiry → loses full premium", () => {
    const opt = option({
      symbol: "AAPL",
      optionType: "call",
      contracts: 1,
      strike: 250,
      expiration,
      premium: 200,
    });
    const portfolio: Portfolio = { updatedAt: "2026-04-26T00:00:00Z", positions: [opt] };
    const snap = snapshot(
      [makeRow({ symbol: "AAPL", composite: 70, price: 220 })],
      snapshotDate,
    );
    const result = evaluatePortfolio(portfolio, snap);
    const e = result.positions[0]!;
    if (e.kind !== "option") throw new Error("expected option");
    const otm = e.milestones.find((m) => m.scenario === "expires-otm");
    expect(otm?.optionPnl).toBe(-200);
  });

  it("milestones: short call called-away scenario shows premium minus assignment intrinsic", () => {
    // Short call strike $200, premium $600. At-strike scenario:
    // intrinsic = 0, so option leg = +600 (full premium kept).
    const opt = option({
      symbol: "AAPL",
      optionType: "call",
      contracts: -1,
      strike: 200,
      expiration,
      premium: 600,
    });
    const portfolio: Portfolio = { updatedAt: "2026-04-26T00:00:00Z", positions: [opt] };
    const snap = snapshot(
      [makeRow({ symbol: "AAPL", composite: 70, price: 195 })],
      snapshotDate,
    );
    const result = evaluatePortfolio(portfolio, snap);
    const e = result.positions[0]!;
    if (e.kind !== "option") throw new Error("expected option");
    const called = e.milestones.find((m) => m.scenario === "called-away");
    expect(called?.optionPnl).toBe(600);
  });

  it("milestones: covered call combinedPnl includes stock leg at strike", () => {
    const stk = stock({ symbol: "AAPL", shares: 100, costBasis: 18000 }); // $180/share basis
    const opt = option({
      symbol: "AAPL",
      optionType: "call",
      contracts: -1,
      strike: 200,
      expiration,
      premium: 600,
      pairedStockId: stk.id,
    });
    const portfolio: Portfolio = {
      updatedAt: "2026-04-26T00:00:00Z",
      positions: [stk, opt],
    };
    const snap = snapshot(
      [makeRow({ symbol: "AAPL", composite: 70, price: 195 })],
      snapshotDate,
    );
    const result = evaluatePortfolio(portfolio, snap);
    const optEval = result.positions[1]!;
    if (optEval.kind !== "option") throw new Error("expected option");
    const called = optEval.milestones.find((m) => m.scenario === "called-away")!;
    // At strike $200: stock realized = (200-180)*100 = 2000.
    // Option = +600. Combined = 2600.
    expect(called.combinedPnl).toBe(2600);
  });
});

describe("evaluatePortfolio — cash positions", () => {
  it("accrues simple interest from entryDate to snapshot date", () => {
    const c = cash({
      symbol: "SPAXX",
      amount: 10000,
      yieldPct: 4.85,
      entryDate: "2026-01-01",
    });
    const portfolio: Portfolio = { updatedAt: "2026-04-26T00:00:00Z", positions: [c] };
    const snap = snapshot([], "2026-04-26"); // 115 days later
    const result = evaluatePortfolio(portfolio, snap);
    const e = result.positions[0]!;
    if (e.kind !== "cash") throw new Error("expected cash");
    expect(e.daysHeld).toBe(115);
    // 10000 × 0.0485 × 115/365 ≈ 152.81
    expect(e.accruedInterest).toBeCloseTo(152.81, 1);
    expect(e.currentValue).toBeCloseTo(10152.81, 1);
  });

  it("rolls cash into totalMarketValue and aggregateAccruedInterest summary", () => {
    const c = cash({
      symbol: "BIL",
      amount: 5000,
      yieldPct: 4.5,
      entryDate: "2026-01-01",
    });
    const portfolio: Portfolio = { updatedAt: "2026-04-26T00:00:00Z", positions: [c] };
    const result = evaluatePortfolio(portfolio, snapshot([], "2026-04-26"));
    expect(result.summary.cashPositions).toBe(1);
    expect(result.summary.aggregateAccruedInterest).toBeCloseTo(70.89, 1); // 5000 × 0.045 × 115/365
    expect(result.summary.totalMarketValue).toBeCloseTo(5070.89, 1);
  });
});

describe("evaluatePortfolio — summary aggregation", () => {
  it("counts each position type and sums market value across types", () => {
    const portfolio: Portfolio = {
      updatedAt: "2026-04-26T00:00:00Z",
      positions: [
        stock({ symbol: "AAPL", shares: 10, costBasis: 1500 }),
        stock({ symbol: "MSFT", shares: 5, costBasis: 2000 }),
        option({
          symbol: "AAPL",
          optionType: "call",
          contracts: -1,
          strike: 200,
          expiration: "2026-06-19",
          premium: 300,
        }),
        cash({ symbol: "SPAXX", amount: 5000, yieldPct: 4.85, entryDate: "2026-01-01" }),
      ],
    };
    const snap = snapshot(
      [
        makeRow({ symbol: "AAPL", composite: 70, price: 180 }), // intrinsic = 0
        makeRow({ symbol: "MSFT", composite: 70, price: 440 }),
      ],
      "2026-04-26",
    );
    const result = evaluatePortfolio(portfolio, snap);
    expect(result.summary.stockPositions).toBe(2);
    expect(result.summary.optionPositions).toBe(1);
    expect(result.summary.cashPositions).toBe(1);
    expect(result.summary.stocksInSnapshot).toBe(2);
  });
});

/**
 * 2026-05-26: portfolio shows unrealized P&L using actual bid/ask
 * from refresh time (no live fetch — refresh writes snapshot.quote.bid
 * and per-symbol option JSON chain bids/asks). The evaluator computes
 * a market-bid-based P&L on top of the existing close-price-based one.
 */
describe("evaluatePortfolio — bid-based G/L (refresh-time live quotes)", () => {
  it("computes bidPnl on a stock using snapshot bid (not close price)", () => {
    const row = makeRow({ symbol: "AAPL", composite: 70, price: 160 });
    row.bid = 159.5;
    row.ask = 160.1;
    const snap = snapshot([row]);
    const portfolio: Portfolio = {
      updatedAt: "2026-05-26T00:00:00Z",
      positions: [
        stock({ symbol: "AAPL", shares: 100, costBasis: 15000 }), // $150/share
      ],
    };
    const result = evaluatePortfolio(portfolio, snap);
    const eval0 = result.positions[0]!;
    expect(eval0.kind).toBe("stock");
    if (eval0.kind !== "stock") return;
    expect(eval0.currentBid).toBe(159.5);
    // (159.5 - 150) × 100 = +950
    expect(eval0.bidPnlDollars).toBeCloseTo(950, 2);
    // bidPnlPct = 950 / 15000 × 100 = 6.333%
    expect(eval0.bidPnlPct).toBeCloseTo(6.333, 2);
  });

  it("falls back to null bidPnl when snapshot bid is missing", () => {
    const row = makeRow({ symbol: "ILQD", composite: 50, price: 100 });
    // bid/ask not set on row → null
    const snap = snapshot([row]);
    const portfolio: Portfolio = {
      updatedAt: "2026-05-26T00:00:00Z",
      positions: [stock({ symbol: "ILQD", shares: 100, costBasis: 9000 })],
    };
    const result = evaluatePortfolio(portfolio, snap);
    const eval0 = result.positions[0]!;
    if (eval0.kind !== "stock") return;
    expect(eval0.currentBid).toBeNull();
    expect(eval0.bidPnlDollars).toBeNull();
    expect(eval0.bidPnlPct).toBeNull();
  });

  it("computes markToMarketPnl on a SHORT put using the chain ask (cost to close)", () => {
    // Short 1 put: sold at $3.00 premium ($300). Current ask = $1.60.
    // Cost to close = $1.60 × 100 = $160. P&L = $300 − $160 = +$140.
    const row = makeRow({ symbol: "AAPL", composite: 70, price: 160 });
    const snap = snapshot([row]);
    const portfolio: Portfolio = {
      updatedAt: "2026-05-26T00:00:00Z",
      positions: [
        option({
          symbol: "AAPL",
          optionType: "put",
          contracts: -1, // SHORT
          strike: 150,
          expiration: "2026-06-19",
          premium: 300,
        }),
      ],
    };
    const lookup = () => ({ bid: 1.5, ask: 1.6 });
    const result = evaluatePortfolio(portfolio, snap, { optionQuoteLookup: lookup });
    const opt = result.positions[0]!;
    if (opt.kind !== "option") return;
    expect(opt.currentBid).toBe(1.5);
    expect(opt.currentAsk).toBe(1.6);
    expect(opt.markToMarketPnlDollars).toBeCloseTo(140, 2);
  });

  it("computes markToMarketPnl on a LONG put using the chain bid (sell-back proceeds)", () => {
    // Long 1 put: paid $3.00 premium ($300). Current bid = $1.50.
    // Sell-back proceeds = $1.50 × 100 = $150. P&L = $150 − $300 = −$150.
    const row = makeRow({ symbol: "AAPL", composite: 70, price: 160 });
    const snap = snapshot([row]);
    const portfolio: Portfolio = {
      updatedAt: "2026-05-26T00:00:00Z",
      positions: [
        option({
          symbol: "AAPL",
          optionType: "put",
          contracts: 1, // LONG
          strike: 150,
          expiration: "2026-06-19",
          premium: 300,
        }),
      ],
    };
    const lookup = () => ({ bid: 1.5, ask: 1.6 });
    const result = evaluatePortfolio(portfolio, snap, { optionQuoteLookup: lookup });
    const opt = result.positions[0]!;
    if (opt.kind !== "option") return;
    expect(opt.markToMarketPnlDollars).toBeCloseTo(-150, 2);
  });

  it("yields null markToMarketPnl when no chain quote is available for the contract", () => {
    const row = makeRow({ symbol: "AAPL", composite: 70, price: 160 });
    const snap = snapshot([row]);
    const portfolio: Portfolio = {
      updatedAt: "2026-05-26T00:00:00Z",
      positions: [
        option({
          symbol: "AAPL",
          optionType: "put",
          contracts: -1,
          strike: 150,
          expiration: "2026-06-19",
          premium: 300,
        }),
      ],
    };
    // No lookup → contract has no quote
    const result = evaluatePortfolio(portfolio, snap);
    const opt = result.positions[0]!;
    if (opt.kind !== "option") return;
    expect(opt.currentBid).toBeNull();
    expect(opt.currentAsk).toBeNull();
    expect(opt.markToMarketPnlDollars).toBeNull();
  });
});
