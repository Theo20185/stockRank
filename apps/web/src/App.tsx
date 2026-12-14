import { useEffect, useMemo, useState } from "react";
import type {
  FvTrendArtifact,
  MarketRegimeArtifact,
  OptionsSummary,
  Portfolio,
  Snapshot,
} from "@stockrank/core";
import { EMPTY_PORTFOLIO } from "@stockrank/core";
import { computeMarketRegime } from "@stockrank/core";
import {
  rank,
  fairValueFor,
  evaluatePortfolio,
  bucketRationaleFor,
  DEFAULT_WEIGHTS,
  type CategoryWeights,
  type OptionQuoteLookup,
  type OptionsView,
} from "@stockrank/ranking";
import { loadSnapshot } from "./snapshot/loader.js";
import { loadOptionsSummary } from "./snapshot/options-summary-loader.js";
import { loadOptionsView } from "./snapshot/options-loader.js";
import { applyFvTrend, loadFvTrend } from "./snapshot/fv-trend-loader.js";
import { loadPortfolio, savePortfolio } from "./snapshot/portfolio-loader.js";
import { loadMarketRegime } from "./snapshot/market-regime-loader.js";
import { useSpaxxRate } from "./lib/spaxx-rate.js";
import { useHashRoute } from "./router/useHashRoute.js";
import { bucketRows } from "@stockrank/ranking";
import { ResultsScreen } from "./screens/ResultsScreen.js";
import { FiltersScreen } from "./screens/FiltersScreen.js";
import { StockDetailScreen } from "./screens/StockDetailScreen.js";
import { PortfolioScreen } from "./screens/PortfolioScreen.js";
import { CapitalPlanScreen } from "./screens/CapitalPlanScreen.js";
import { MarketRegimeScreen } from "./screens/MarketRegimeScreen.js";

type TabName = "composite" | "portfolio" | "plan" | "regime";

function tabToHash(tab: TabName): string {
  if (tab === "composite") return "/";
  if (tab === "plan") return "/plan";
  if (tab === "regime") return "/regime";
  return "/portfolio";
}

export type AppProps = {
  /** Provided in tests; real app fetches via loadSnapshot at mount. */
  initialSnapshot?: Snapshot;
  /** Provided in tests to short-circuit the summary fetch. */
  initialOptionsSummary?: OptionsSummary | null;
  /** Provided in tests to short-circuit the FV-trend fetch. */
  initialFvTrend?: FvTrendArtifact | null;
  /** Provided in tests to short-circuit the portfolio fetch. */
  initialPortfolio?: Portfolio;
  /** Provided in tests to short-circuit the market-regime fetch. */
  initialMarketRegime?: MarketRegimeArtifact | null;
};

export function App({ initialSnapshot, initialOptionsSummary, initialFvTrend, initialPortfolio, initialMarketRegime }: AppProps = {}) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(
    initialSnapshot ?? null,
  );
  const [optionsSummary, setOptionsSummary] = useState<OptionsSummary | null>(
    initialOptionsSummary ?? null,
  );
  const [fvTrend, setFvTrend] = useState<FvTrendArtifact | null>(
    initialFvTrend ?? null,
  );
  const [portfolio, setPortfolio] = useState<Portfolio>(
    initialPortfolio ?? EMPTY_PORTFOLIO,
  );
  const [marketRegime, setMarketRegime] = useState<MarketRegimeArtifact | null>(
    initialMarketRegime ?? null,
  );
  const [error, setError] = useState<string | null>(null);
  const [weights, setWeights] = useState<CategoryWeights>(DEFAULT_WEIGHTS);
  const [industry, setIndustry] = useState<string | null>(null);
  const [spaxxRate, setSpaxxRate] = useSpaxxRate();
  const { route, navigate } = useHashRoute();

  useEffect(() => {
    if (initialSnapshot) return;
    let cancelled = false;
    loadSnapshot()
      .then((s) => {
        if (!cancelled) setSnapshot(s);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [initialSnapshot]);

  useEffect(() => {
    if (initialOptionsSummary !== undefined) return;
    let cancelled = false;
    loadOptionsSummary().then((s) => {
      if (!cancelled) setOptionsSummary(s);
    });
    return () => {
      cancelled = true;
    };
  }, [initialOptionsSummary]);

  useEffect(() => {
    if (initialFvTrend !== undefined) return;
    let cancelled = false;
    loadFvTrend().then((t) => {
      if (!cancelled) setFvTrend(t);
    });
    return () => {
      cancelled = true;
    };
  }, [initialFvTrend]);

  useEffect(() => {
    if (initialPortfolio !== undefined) return;
    setPortfolio(loadPortfolio());
  }, [initialPortfolio]);

  useEffect(() => {
    if (initialMarketRegime !== undefined) return;
    let cancelled = false;
    loadMarketRegime().then((a) => {
      if (!cancelled) setMarketRegime(a);
    });
    return () => {
      cancelled = true;
    };
  }, [initialMarketRegime]);

  // Load per-symbol options JSONs for every option-holding symbol so
  // the portfolio screen can show live bid/ask + mark-to-market P&L.
  // Reuses the same on-demand loader the stock-detail panel uses (with
  // its 30-minute in-memory cache) so repeated mounts don't re-fetch.
  const [optionQuotesBySymbol, setOptionQuotesBySymbol] = useState<
    Map<string, OptionsView>
  >(new Map());
  useEffect(() => {
    const symbols = new Set<string>();
    for (const p of portfolio.positions) {
      if (p.kind === "option") symbols.add(p.symbol);
    }
    if (symbols.size === 0) {
      setOptionQuotesBySymbol(new Map());
      return;
    }
    let cancelled = false;
    Promise.all(
      [...symbols].map(async (sym) => {
        try {
          const result = await loadOptionsView(sym);
          return result.status === "loaded"
            ? ([sym, result.view] as const)
            : null;
        } catch {
          return null;
        }
      }),
    ).then((entries) => {
      if (cancelled) return;
      const next = new Map<string, OptionsView>();
      for (const e of entries) {
        if (e) next.set(e[0], e[1]);
      }
      setOptionQuotesBySymbol(next);
    });
    return () => {
      cancelled = true;
    };
  }, [portfolio]);

  // Compose the contract-level bid/ask + projection lookup the
  // evaluator consumes. Projection comes from the matching
  // ExpirationView so a held option for July sees July's projected
  // FV/price, not the snapshot-wide trend.
  const optionQuoteLookup: OptionQuoteLookup = useMemo(
    () => (position) => {
      const view = optionQuotesBySymbol.get(position.symbol);
      if (!view) return null;
      const exp = view.expirations.find(
        (e) => e.expiration === position.expiration,
      );
      if (!exp?.chain) return null;
      const pool =
        position.optionType === "call" ? exp.chain.calls : exp.chain.puts;
      const match = pool.find((c) => c.strike === position.strike);
      if (!match) return null;
      return { bid: match.bid, ask: match.ask, projection: exp.projection ?? null };
    },
    [optionQuotesBySymbol],
  );

  const ranked = useMemo(() => {
    if (!snapshot) return null;
    const result = rank({
      companies: snapshot.companies,
      snapshotDate: snapshot.snapshotDate,
      weights,
    });
    for (const row of result.rows) {
      const company = snapshot.companies.find((c) => c.symbol === row.symbol);
      if (company) row.fairValue = fairValueFor(company, snapshot.companies);
      // optionsLiquid defaults to true from rank(); the summary, if loaded,
      // overrides it. A symbol with no entry in summary.symbols is treated
      // as liquid-unknown (kept true) so that pre-options snapshots don't
      // accidentally empty the Ranked bucket.
      if (optionsSummary && optionsSummary.symbols[row.symbol] !== undefined) {
        const best = optionsSummary.symbols[row.symbol]!;
        row.optionsLiquid = best.bestCallAnnualized !== null && best.bestPutAnnualized !== null;
      }
    }
    // fvTrend defaults to "insufficient_data" from rank(); the loaded
    // artifact, if available, overrides it (informational only since
    // the H10 removal — drill-down + rationale, never bucketing).
    applyFvTrend(result.rows, fvTrend);
    // Stamp fair value on ineligible rows too — they still have
    // fundamentals, just failed the quality floor; users may want to
    // see what the model would project even on Avoid names.
    for (const row of result.ineligibleRows) {
      const company = snapshot.companies.find((c) => c.symbol === row.symbol);
      if (company) row.fairValue = fairValueFor(company, snapshot.companies);
    }
    return result;
  }, [snapshot, weights, optionsSummary, fvTrend]);

  // Regime state for the Market tab's dot on every screen; null when
  // the artifact is missing or below the 200-close minimum (tab then
  // reads plain "Market").
  const regimeState = useMemo(() => {
    if (!marketRegime) return null;
    const signal = computeMarketRegime(marketRegime.closes);
    return signal.state === "insufficient-data" ? null : signal.state;
  }, [marketRegime]);

  const industries = useMemo(() => {
    if (!ranked) return [] as string[];
    const set = new Set<string>();
    for (const r of ranked.rows) set.add(r.industry);
    return [...set].sort();
  }, [ranked]);

  if (error) {
    return (
      <main className="app app--message">
        <h1>StockRank</h1>
        <p role="alert">Failed to load snapshot: {error}</p>
        <p>
          Run <code>npm run ingest</code> to produce
          <code> public/data/snapshot-latest.json</code>, then reload.
        </p>
      </main>
    );
  }

  if (!snapshot || !ranked) {
    return (
      <main className="app app--message">
        <h1>StockRank</h1>
        <p role="status">Loading snapshot…</p>
      </main>
    );
  }

  // Route → screen.
  if (route.name === "filters") {
    return (
      <main className="app">
        <FiltersScreen
          industries={industries}
          industry={industry}
          weights={weights}
          onIndustryChange={setIndustry}
          onWeightsChange={setWeights}
          onBack={() => navigate("/")}
        />
      </main>
    );
  }

  if (route.name === "stock") {
    // The row may live in either bucket — search both rows (eligible)
    // and ineligibleRows (failed §4 floor) so detail pages render for
    // every name in the universe.
    const row =
      ranked.rows.find((r) => r.symbol === route.symbol) ??
      ranked.ineligibleRows.find((r) => r.symbol === route.symbol) ??
      null;
    const trendSamples = fvTrend?.symbols[route.symbol]?.quarterly;
    const rationale = row ? bucketRationaleFor(row, ranked) : null;
    return (
      <main className="app">
        <StockDetailScreen
          row={row}
          symbol={route.symbol}
          spaxxRate={spaxxRate}
          onSpaxxRateChange={setSpaxxRate}
          onBack={() => navigate("/")}
          fvTrendSamples={trendSamples}
          rationale={rationale}
        />
      </main>
    );
  }

  if (route.name === "regime") {
    return (
      <main className="app">
        <MarketRegimeScreen
          artifact={marketRegime}
          onSelectTab={(tab) => navigate(tabToHash(tab))}
        />
      </main>
    );
  }

  if (route.name === "portfolio") {
    const evaluation = evaluatePortfolio(portfolio, ranked, { optionQuoteLookup });
    const handlePortfolioChange = (next: typeof portfolio) => {
      setPortfolio(next);
      savePortfolio(next);
    };
    return (
      <main className="app">
        <PortfolioScreen
          portfolio={portfolio}
          evaluation={evaluation}
          regimeState={regimeState}
          onPortfolioChange={handlePortfolioChange}
          onSelectStock={(symbol) =>
            navigate(`/stock/${encodeURIComponent(symbol)}`)
          }
          onSelectTab={(tab) => navigate(tabToHash(tab))}
        />
      </main>
    );
  }

  if (route.name === "plan") {
    const allRows = [...ranked.rows, ...ranked.ineligibleRows];
    const buckets = bucketRows(allRows);
    return (
      <main className="app">
        <CapitalPlanScreen
          rankedRows={buckets.ranked}
          regimeState={regimeState}
          onSelectTab={(tab) => navigate(tabToHash(tab))}
          onSelectStock={(symbol) =>
            navigate(`/stock/${encodeURIComponent(symbol)}`)
          }
        />
      </main>
    );
  }

  // Default: results.
  return (
    <main className="app">
      <ResultsScreen
        snapshot={snapshot}
        ranked={ranked}
        regimeState={regimeState}
        industry={industry}
        weights={weights}
        optionsSummary={optionsSummary}
        tab="composite"
        onSelectTab={(tab) => navigate(tabToHash(tab))}
        onSelectStock={(symbol) =>
          navigate(`/stock/${encodeURIComponent(symbol)}`)
        }
        onEditFilters={() => navigate("/filters")}
      />
    </main>
  );
}
