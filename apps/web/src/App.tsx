import { useEffect, useMemo, useState } from "react";
import type {
  FvTrendArtifact,
  MarketRegimeArtifact,
  SafeHarborsArtifact,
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
} from "@stockrank/ranking";
import { loadSnapshot } from "./snapshot/loader.js";
import { applyFvTrend, loadFvTrend } from "./snapshot/fv-trend-loader.js";
import { loadPortfolio, savePortfolio } from "./snapshot/portfolio-loader.js";
import { loadMarketRegime } from "./snapshot/market-regime-loader.js";
import { loadSafeHarbors } from "./snapshot/safe-harbors-loader.js";
import { loadArtifactVersion } from "./snapshot/manifest-loader.js";
import { useHashRoute } from "./router/useHashRoute.js";
import { ResultsScreen } from "./screens/ResultsScreen.js";
import { FiltersScreen } from "./screens/FiltersScreen.js";
import { StockDetailScreen } from "./screens/StockDetailScreen.js";
import { PortfolioScreen } from "./screens/PortfolioScreen.js";
import { MarketRegimeScreen } from "./screens/MarketRegimeScreen.js";

type TabName = "composite" | "portfolio" | "regime";

function tabToHash(tab: TabName): string {
  if (tab === "composite") return "/";
  if (tab === "regime") return "/regime";
  return "/portfolio";
}

export type AppProps = {
  /** Provided in tests; real app fetches via loadSnapshot at mount. */
  initialSnapshot?: Snapshot;
  /** Provided in tests to short-circuit the FV-trend fetch. */
  initialFvTrend?: FvTrendArtifact | null;
  /** Provided in tests to short-circuit the portfolio fetch. */
  initialPortfolio?: Portfolio;
  /** Provided in tests to short-circuit the market-regime fetch. */
  initialMarketRegime?: MarketRegimeArtifact | null;
  /** Provided in tests to short-circuit the safe-harbors fetch. */
  initialSafeHarbors?: SafeHarborsArtifact | null;
};

export function App({ initialSnapshot, initialFvTrend, initialPortfolio, initialMarketRegime, initialSafeHarbors }: AppProps = {}) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(
    initialSnapshot ?? null,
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
  const [safeHarbors, setSafeHarbors] = useState<SafeHarborsArtifact | null>(
    initialSafeHarbors ?? null,
  );
  const [error, setError] = useState<string | null>(null);
  const [weights, setWeights] = useState<CategoryWeights>(DEFAULT_WEIGHTS);
  const [industry, setIndustry] = useState<string | null>(null);
  const { route, navigate } = useHashRoute();

  // Deploy version for artifact cache keys (manifest-loader.ts):
  // undefined = manifest not resolved yet (artifact fetches hold),
  // null = no manifest → per-load cache busting, string = version key.
  const [artifactVersion, setArtifactVersion] = useState<
    string | null | undefined
  >(undefined);

  const willFetchArtifacts =
    !initialSnapshot ||
    initialFvTrend === undefined ||
    initialMarketRegime === undefined ||
    initialSafeHarbors === undefined;

  useEffect(() => {
    if (!willFetchArtifacts) return;
    let cancelled = false;
    loadArtifactVersion().then((v) => {
      if (!cancelled) setArtifactVersion(v);
    });
    return () => {
      cancelled = true;
    };
  }, [willFetchArtifacts]);

  useEffect(() => {
    if (initialSnapshot) return;
    if (artifactVersion === undefined) return;
    let cancelled = false;
    loadSnapshot(fetch, artifactVersion ?? undefined)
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
  }, [initialSnapshot, artifactVersion]);

  useEffect(() => {
    if (initialFvTrend !== undefined) return;
    if (artifactVersion === undefined) return;
    let cancelled = false;
    loadFvTrend(fetch, artifactVersion ?? undefined).then((t) => {
      if (!cancelled) setFvTrend(t);
    });
    return () => {
      cancelled = true;
    };
  }, [initialFvTrend, artifactVersion]);

  useEffect(() => {
    if (initialPortfolio !== undefined) return;
    setPortfolio(loadPortfolio());
  }, [initialPortfolio]);

  useEffect(() => {
    if (initialMarketRegime !== undefined) return;
    if (artifactVersion === undefined) return;
    let cancelled = false;
    loadMarketRegime(fetch, artifactVersion ?? undefined).then((a) => {
      if (!cancelled) setMarketRegime(a);
    });
    return () => {
      cancelled = true;
    };
  }, [initialMarketRegime, artifactVersion]);

  useEffect(() => {
    if (initialSafeHarbors !== undefined) return;
    if (artifactVersion === undefined) return;
    let cancelled = false;
    loadSafeHarbors(fetch, artifactVersion ?? undefined).then((a) => {
      if (!cancelled) setSafeHarbors(a);
    });
    return () => {
      cancelled = true;
    };
  }, [initialSafeHarbors, artifactVersion]);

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
  }, [snapshot, weights, fvTrend]);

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
          harbors={safeHarbors}
          onSelectTab={(tab) => navigate(tabToHash(tab))}
        />
      </main>
    );
  }

  if (route.name === "portfolio") {
    const evaluation = evaluatePortfolio(portfolio, ranked);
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

  // Default: results.
  return (
    <main className="app">
      <ResultsScreen
        snapshot={snapshot}
        ranked={ranked}
        regimeState={regimeState}
        industry={industry}
        weights={weights}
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
