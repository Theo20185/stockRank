#!/usr/bin/env tsx
/**
 * Exclusion-band (hysteresis) experiment for the basket design
 * (2026-11-29). Question: when the basket excludes the bottom tail of
 * the eligible cohort by composite, what do different cut depths and
 * entry/exit gaps do to (a) churn/whipsaw and (b) returns?
 *
 * A policy "band-20-30" sells a held name when it falls into the
 * bottom 20% and buys a name back only when it rises out of the
 * bottom 30% (the user's "buy above 30 / sell through 20" framing).
 * "line-10" (exit = enter = 10%) is the memoryless production rule
 * (bucketRows' bottom-decile Avoid cut). Floor-fails and
 * model-incompatible industries are excluded throughout, exactly as
 * in production — the experiment varies only the composite-tail line.
 *
 * Two data sources, two modes:
 *
 *   --live  Replays the real refresh history: every chore(snapshot)
 *           commit's snapshot-latest.json (Apr 2026 →), re-ranked
 *           with TODAY's engine (so code-version drift doesn't
 *           masquerade as churn), at the actual refresh cadence.
 *           Measures the churn the live system would generate and a
 *           shadow P&L over the archive span.
 *
 *   --pit   Point-in-time panel at month-ends over --years (default
 *           12): PIT S&P membership (changes ledger) + delisted
 *           recovery (Phase 2D), EDGAR-synthesized snapshots, the
 *           production ranker, and total-return monthly forward
 *           returns. Measures what each policy would have earned
 *           across the house regime windows (pre-COVID / COVID /
 *           recent).
 *
 * Both modes cache their panel (tmp/band-*-panel.json); pass
 * --rebuild-panel to force a rebuild. Reports go to stdout and
 * tmp/band-report-{mode}.md.
 *
 * Usage:
 *   npx tsx scripts/backtest-band.ts --live [--rebuild-panel]
 *   npx tsx scripts/backtest-band.ts --pit [--years 12] [--rebuild-panel]
 */

import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { CompanySnapshot, Snapshot } from "@stockrank/core";
import { classifyRow, rank } from "@stockrank/ranking";
import {
  simulateBand,
  type BandPolicy,
  type BandSimResult,
  type PanelDate,
} from "./band-policy.js";
import {
  monthEnds,
  priceAtOrAfter,
  pullHistory,
  type SymbolHistory,
} from "./backtest.js";
import { loadSp500Universe } from "../packages/data/src/universe/loader.js";
import { loadHistoryArtifact } from "../packages/data/src/universe/wikipedia-history-cache.js";
import {
  buildMembershipHistory,
  membersAt,
} from "../packages/data/src/universe/wikipedia-history.js";
import {
  extractDelistedSymbols,
} from "../packages/data/src/universe/delisted-symbols.js";
import {
  EdgarNotFoundError,
  fetchCompanyFacts,
  synthesizeSnapshotAt,
  type SymbolProfile,
} from "../packages/data/src/edgar/index.js";
import type { EdgarCompanyFacts } from "../packages/data/src/edgar/types.js";
import type { HistoricalBar } from "../packages/data/src/edgar/mapper.js";

// ─── Policy grid ─────────────────────────────────────────────────────────

const POLICIES: BandPolicy[] = [
  // Single lines (memoryless) — line-10 is the production Avoid cut.
  { name: "line-10", exitPct: 0.10, enterPct: 0.10 },
  { name: "line-15", exitPct: 0.15, enterPct: 0.15 },
  { name: "line-20", exitPct: 0.20, enterPct: 0.20 },
  { name: "line-25", exitPct: 0.25, enterPct: 0.25 },
  // Decile-centered bands.
  { name: "band-8-12", exitPct: 0.08, enterPct: 0.12 },
  { name: "band-5-15", exitPct: 0.05, enterPct: 0.15 },
  // Mid-depth bands.
  { name: "band-12-18", exitPct: 0.12, enterPct: 0.18 },
  { name: "band-16-24", exitPct: 0.16, enterPct: 0.24 },
  // Quartile-centered bands — band-20-30 is the user's proposal.
  { name: "band-20-30", exitPct: 0.20, enterPct: 0.30 },
  { name: "band-22-28", exitPct: 0.22, enterPct: 0.28 },
  { name: "band-15-35", exitPct: 0.15, enterPct: 0.35 },
];

const MARQUEE = ["AAPL", "AVGO", "HD", "JNJ", "WMT", "DIS", "CIEN", "ETR"];

// ─── Shared panel shape ──────────────────────────────────────────────────

/** One eligible name at one panel date, with everything both the
 * simulator and the return/weight computations need. */
type PanelRow = {
  s: string; // symbol
  c: number; // composite (current engine, DEFAULT_WEIGHTS)
  mc: number; // marketCap at the date (0 when unknown)
  /** Forward return over the leg starting at this date (to the next
   * panel date). NaN when no forward price exists (final date, or the
   * name's price series ends inside the leg with nothing to mark on). */
  r: number;
};

type BandPanelDate = {
  date: string;
  rows: PanelRow[];
};

type BandPanel = {
  mode: "live" | "pit";
  builtAt: string;
  meta: string;
  dates: BandPanelDate[];
};

function toSimPanel(panel: BandPanel): PanelDate[] {
  return panel.dates.map((d) => ({
    date: d.date,
    eligible: d.rows.map((row) => ({ symbol: row.s, composite: row.c })),
  }));
}

// ─── Metrics over a simulated membership series ──────────────────────────

type WindowSpec = { name: string; start: string; end: string };

type PolicyWindowMetrics = {
  policy: string;
  window: string;
  nDates: number;
  years: number;
  ewCumulative: number;
  ewAnnualized: number;
  cwCumulative: number;
  cwAnnualized: number;
  excludedEwAnnualized: number | null;
  avgExcludedNameShare: number;
  avgExcludedCapShare: number;
  policyTradesPerYear: number;
  reentriesPerYear: number;
  universeTradesPerYear: number;
};

function yearsBetween(aIso: string, bIso: string): number {
  const a = new Date(`${aIso}T00:00:00Z`).getTime();
  const b = new Date(`${bIso}T00:00:00Z`).getTime();
  return (b - a) / (365.25 * 24 * 3600 * 1000);
}

function annualize(cumulative: number, years: number): number {
  if (years <= 0) return 0;
  return Math.pow(1 + cumulative, 1 / years) - 1;
}

/**
 * Compound a membership rule over the panel inside a window.
 * `member` decides whether a row's return joins the portfolio leg at
 * that date. EW = mean of member returns; CW = marketCap-weighted at
 * the decision date. Legs with no members contribute 0.
 */
function compoundOver(
  panel: BandPanel,
  window: WindowSpec,
  member: (date: string, row: PanelRow) => boolean,
): { ew: number; cw: number; nDates: number; firstDate: string | null; lastDate: string | null } {
  let ew = 1;
  let cw = 1;
  let nDates = 0;
  let firstDate: string | null = null;
  let lastDate: string | null = null;
  // The last panel date has no forward leg — it only closes the
  // previous one, so iterate all but the final date.
  for (let i = 0; i < panel.dates.length - 1; i += 1) {
    const d = panel.dates[i]!;
    if (d.date < window.start || d.date > window.end) continue;
    const members = d.rows.filter((row) => member(d.date, row) && Number.isFinite(row.r));
    nDates += 1;
    if (firstDate === null) firstDate = d.date;
    lastDate = panel.dates[i + 1]!.date;
    if (members.length === 0) continue;
    const ewLeg = members.reduce((a, row) => a + row.r, 0) / members.length;
    const totalCap = members.reduce((a, row) => a + (row.mc > 0 ? row.mc : 0), 0);
    const cwLeg =
      totalCap > 0
        ? members.reduce((a, row) => a + (row.mc > 0 ? (row.mc / totalCap) * row.r : 0), 0)
        : ewLeg;
    ew *= 1 + ewLeg;
    cw *= 1 + cwLeg;
  }
  return { ew: ew - 1, cw: cw - 1, nDates, firstDate, lastDate };
}

function metricsFor(
  panel: BandPanel,
  window: WindowSpec,
  sim: BandSimResult,
): PolicyWindowMetrics {
  const held = (date: string, row: PanelRow): boolean =>
    sim.heldByDate.get(date)?.has(row.s) ?? false;
  const kept = compoundOver(panel, window, held);
  const excluded = compoundOver(panel, window, (date, row) => !held(date, row));
  const years =
    kept.firstDate && kept.lastDate ? yearsBetween(kept.firstDate, kept.lastDate) : 0;

  // Average excluded shares over the window's decision dates.
  let nameShareSum = 0;
  let capShareSum = 0;
  let nShare = 0;
  for (const d of panel.dates) {
    if (d.date < window.start || d.date > window.end) continue;
    const heldSet = sim.heldByDate.get(d.date);
    if (!heldSet || d.rows.length === 0) continue;
    const excludedRows = d.rows.filter((row) => !heldSet.has(row.s));
    nameShareSum += excludedRows.length / d.rows.length;
    const totalCap = d.rows.reduce((a, row) => a + (row.mc > 0 ? row.mc : 0), 0);
    if (totalCap > 0) {
      capShareSum +=
        excludedRows.reduce((a, row) => a + (row.mc > 0 ? row.mc : 0), 0) / totalCap;
    }
    nShare += 1;
  }

  const inWindow = (d: string): boolean => d >= window.start && d <= window.end;
  const policyTrades = sim.events.filter(
    (e) => inWindow(e.date) && (e.kind === "policy-sell" || e.kind === "policy-buy"),
  ).length;
  // Exact rebuy count: walk events chronologically, count in-window
  // policy-buys of names policy-sold at any earlier date.
  let reentries = 0;
  {
    const sold = new Set<string>();
    for (const e of sim.events) {
      if (e.kind === "policy-sell") sold.add(e.symbol);
      else if (e.kind === "policy-buy" && inWindow(e.date) && sold.has(e.symbol)) {
        reentries += 1;
      }
    }
  }
  const universeTrades = sim.events.filter(
    (e) =>
      inWindow(e.date) &&
      (e.kind === "universe-enter-held" || e.kind === "universe-exit"),
  ).length;

  return {
    policy: sim.policy.name,
    window: window.name,
    nDates: kept.nDates,
    years,
    ewCumulative: kept.ew,
    ewAnnualized: annualize(kept.ew, years),
    cwCumulative: kept.cw,
    cwAnnualized: annualize(kept.cw, years),
    excludedEwAnnualized:
      excluded.nDates > 0 ? annualize(excluded.ew, years) : null,
    avgExcludedNameShare: nShare > 0 ? nameShareSum / nShare : 0,
    avgExcludedCapShare: nShare > 0 ? capShareSum / nShare : 0,
    policyTradesPerYear: years > 0 ? policyTrades / years : 0,
    reentriesPerYear: years > 0 ? reentries / years : 0,
    universeTradesPerYear: years > 0 ? universeTrades / years : 0,
  };
}

// ─── Live mode: replay the refresh archive ───────────────────────────────

type RefreshCommit = { sha: string; date: string };

function listRefreshCommits(): RefreshCommit[] {
  const log = execSync(
    'git log --format="%H|%s" -- public/data/snapshot-latest.json',
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  const seen = new Set<string>();
  const commits: RefreshCommit[] = [];
  for (const line of log.split("\n")) {
    const m = line.match(/^([0-9a-f]{40})\|chore\(snapshot\): refresh (\d{4}-\d{2}-\d{2})/);
    if (!m) continue;
    const date = m[2]!;
    // Log is newest-first: the first commit seen for a date is that
    // day's final refresh — keep it, skip earlier same-day attempts.
    if (seen.has(date)) continue;
    seen.add(date);
    commits.push({ sha: m[1]!, date });
  }
  commits.reverse(); // chronological
  return commits;
}

function eligibleRowsFor(
  companies: CompanySnapshot[],
  snapshotDate: string,
): Array<{ s: string; c: number; mc: number; price: number }> {
  const ranked = rank({ companies, snapshotDate });
  const out: Array<{ s: string; c: number; mc: number; price: number }> = [];
  for (const row of ranked.rows) {
    if (classifyRow(row) === "avoid") continue; // model-incompatible industries
    if (!(row.composite > 0)) continue;
    out.push({ s: row.symbol, c: row.composite, mc: row.marketCap, price: row.price });
  }
  return out;
}

function buildLivePanel(): BandPanel {
  const commits = listRefreshCommits();
  console.log(`live: ${commits.length} refresh snapshots (${commits[0]?.date} → ${commits[commits.length - 1]?.date})`);
  type Staged = { date: string; rows: Array<{ s: string; c: number; mc: number; price: number }> };
  const staged: Staged[] = [];
  for (const { sha, date } of commits) {
    try {
      const raw = execSync(`git show ${sha}:public/data/snapshot-latest.json`, {
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
      });
      const snap = JSON.parse(raw) as Snapshot;
      const rows = eligibleRowsFor(snap.companies, date);
      staged.push({ date, rows });
      console.log(`  ${date}: ${snap.companies.length} companies → ${rows.length} eligible`);
    } catch (err) {
      console.warn(`  ${date} (${sha.slice(0, 7)}): skipped — ${err instanceof Error ? err.message.slice(0, 120) : err}`);
    }
  }

  // Forward returns between consecutive snapshots from snapshot
  // prices, with a split guard: when the price return and the
  // marketCap return disagree by more than 25 pp, the move is a share
  // -basis artifact (split/basis glitch), not a market move — use the
  // cap return. Dividends are not captured (price-only) — fine for
  // cross-policy comparison, understated ~1.5%/yr absolute.
  const dates: BandPanelDate[] = staged.map((st, i) => {
    const next = staged[i + 1];
    const nextBySym = new Map<string, { mc: number; price: number }>();
    if (next) for (const row of next.rows) nextBySym.set(row.s, row);
    const rows: PanelRow[] = st.rows.map((row) => {
      let r = NaN;
      const fwd = next ? nextBySym.get(row.s) : undefined;
      if (fwd && row.price > 0 && fwd.price > 0) {
        r = fwd.price / row.price - 1;
        if (row.mc > 0 && fwd.mc > 0) {
          const rCap = fwd.mc / row.mc - 1;
          if (Math.abs(r - rCap) > 0.25) r = rCap;
        }
      } else if (next) {
        // Name left the eligible set next refresh — no mark; treat the
        // leg as flat rather than guessing (it exits the universe).
        r = 0;
      }
      return { s: row.s, c: row.c, mc: row.mc, r };
    });
    return { date: st.date, rows };
  });

  return {
    mode: "live",
    builtAt: new Date().toISOString(),
    meta: `${staged.length} refresh dates, re-ranked with current engine (DEFAULT_WEIGHTS)`,
    dates,
  };
}

// ─── PIT mode: month-end EDGAR panel ─────────────────────────────────────

/**
 * Memory-slimmed SymbolHistory. Holding 500+ full 15-year DAILY
 * histories (plus delisted) blew the 4GB default heap on the first
 * run. The panel only needs month-boundary prices (decisions and
 * returns are month-end to month-end), the split events, and one
 * share count — so keep the first and last bar of each month and drop
 * the Yahoo fundamentals entirely (synthesis runs on EDGAR facts).
 * Momentum carries zero weight under value-deep, so losing intra-
 * month highs/lows does not move the composite ordering.
 */
type SlimBar = { date: string; close: number; closeUnadjusted: number; high: number | null; low: number | null };
type SlimHistory = {
  symbol: string;
  meta: SymbolHistory["meta"];
  splits: SymbolHistory["splits"];
  authoritativeShares: number | null;
  prices: SlimBar[];
};

function slimHistory(h: SymbolHistory): SlimHistory {
  const prices: SlimBar[] = [];
  let currentMonth = "";
  for (let i = 0; i < h.prices.length; i += 1) {
    const p = h.prices[i]!;
    const month = p.date.slice(0, 7);
    const isFirstOfMonth = month !== currentMonth;
    const next = h.prices[i + 1];
    const isLastOfMonth = !next || next.date.slice(0, 7) !== month;
    if (isFirstOfMonth || isLastOfMonth) {
      prices.push({
        date: p.date,
        close: p.close,
        closeUnadjusted: p.closeUnadjusted,
        high: p.high ?? null,
        low: p.low ?? null,
      });
    }
    currentMonth = month;
  }
  return {
    symbol: h.symbol,
    meta: h.meta,
    splits: h.splits,
    authoritativeShares: currentAuthoritativeShares(h),
    prices,
  };
}

function slimPriceAtOrAfter(h: SlimHistory, dateIso: string): SlimBar | null {
  for (const p of h.prices) {
    if (p.date >= dateIso) return p;
  }
  return null;
}

async function buildPitPanel(years: number): Promise<BandPanel> {
  const universe = await loadSp500Universe();
  const symbols: string[] = universe.map((e) => e.symbol);

  console.log(`pit: pulling chart history for ${symbols.length} symbols + SPY (cache-first)...`);
  const histories = new Map<string, SlimHistory>();
  let pulled = 0;
  for (const sym of [...symbols, "SPY"]) {
    try {
      const h = await pullHistory(sym, years, {
        cacheDir: "tmp/backtest-cache",
        refreshCache: false,
        mergeCache: false,
      });
      histories.set(sym, slimHistory(h));
    } catch (err) {
      console.warn(`  ${sym}: pull failed — ${err instanceof Error ? err.message.slice(0, 100) : err}`);
    }
    pulled += 1;
    if (pulled % 100 === 0) console.log(`  ${pulled}/${symbols.length + 1}`);
  }

  console.log(`pit: loading EDGAR fundamentals...`);
  const edgarFacts = new Map<string, EdgarCompanyFacts>();
  let edgarMissing = 0;
  for (const sym of symbols) {
    try {
      edgarFacts.set(sym, await fetchCompanyFacts(sym));
    } catch (err) {
      if (err instanceof EdgarNotFoundError) edgarMissing += 1;
      else console.warn(`  ${sym}: EDGAR failed — ${err instanceof Error ? err.message.slice(0, 100) : err}`);
    }
  }
  console.log(`  EDGAR: ${edgarFacts.size} loaded, ${edgarMissing} missing`);

  console.log(`pit: loading point-in-time membership + delisted (Phase 2D)...`);
  const artifact = await loadHistoryArtifact({ refresh: false });
  const membership = buildMembershipHistory(
    artifact.currentConstituents,
    artifact.changes,
  );
  const delisted = extractDelistedSymbols(
    artifact.changes,
    artifact.currentConstituents,
  );
  let delistedRecovered = 0;
  for (const d of delisted) {
    let chartOk = false;
    try {
      const h = await pullHistory(d.ticker, years, {
        cacheDir: "tmp/backtest-cache",
        refreshCache: false,
        mergeCache: false,
      });
      if (h.prices.length > 0) {
        histories.set(d.ticker, slimHistory(h));
        chartOk = true;
      }
    } catch {
      /* most delisted names have no Yahoo chart — quiet skip */
    }
    if (!chartOk) continue;
    try {
      edgarFacts.set(d.ticker, await fetchCompanyFacts(d.ticker));
      symbols.push(d.ticker);
      delistedRecovered += 1;
    } catch {
      /* EDGAR miss — quiet skip */
    }
  }
  console.log(`  delisted: ${delistedRecovered}/${delisted.length} recovered into the working universe`);

  const allDates = monthEnds(years).sort();
  const today = new Date().toISOString().slice(0, 10);
  const usable = allDates.filter((d) => d <= today);

  const dates: BandPanelDate[] = [];
  for (let i = 0; i < usable.length; i += 1) {
    const date = usable[i]!;
    const nextDate = usable[i + 1] ?? null;
    const members = membersAt(membership, date);
    const companies: CompanySnapshot[] = [];
    for (const sym of symbols) {
      if (!members.has(sym)) continue;
      const h = histories.get(sym);
      const facts = edgarFacts.get(sym);
      if (!h || !facts) continue;
      const shares = h.authoritativeShares;
      if (shares === null) continue;
      const profile: SymbolProfile = {
        symbol: sym,
        name: h.meta.name,
        sector: h.meta.sector,
        industry: h.meta.industry,
        exchange: "NYSE",
        authoritativeShares: shares,
        currency: h.meta.currency,
      };
      const bars: HistoricalBar[] = h.prices.map((p) => ({
        date: p.date,
        close: p.closeUnadjusted,
        high: p.high ?? null,
        low: p.low ?? null,
      }));
      const snap = synthesizeSnapshotAt(facts, bars, date, profile, {
        splits: h.splits,
      });
      if (snap) companies.push(snap);
    }
    if (companies.length < 50) {
      console.log(`  ${date}: only ${companies.length} synthesizable — skipped`);
      continue;
    }
    const eligible = eligibleRowsFor(companies, date);

    // Forward total return over the month (adjclose basis). A name
    // whose series ends inside the leg (delisting) is marked at its
    // last print — standard practice absent delisting-return data.
    const rows: PanelRow[] = eligible.map((row) => {
      let r = NaN;
      if (nextDate) {
        const h = histories.get(row.s)!;
        const entry = slimPriceAtOrAfter(h, date);
        if (entry) {
          const exit = slimPriceAtOrAfter(h, nextDate);
          if (exit) {
            r = exit.close / entry.close - 1;
          } else {
            const lastBar = h.prices[h.prices.length - 1];
            r =
              lastBar && lastBar.date > entry.date
                ? lastBar.close / entry.close - 1
                : 0;
          }
        }
      }
      return { s: row.s, c: row.c, mc: row.mc, r };
    });
    dates.push({ date, rows });
    console.log(`  ${date}: ${companies.length} synthesized → ${eligible.length} eligible`);
  }

  return {
    mode: "pit",
    builtAt: new Date().toISOString(),
    meta: `month-ends over ${years}y, PIT membership + ${delistedRecovered} delisted recovered, current engine (DEFAULT_WEIGHTS)`,
    dates,
  };
}

function currentAuthoritativeShares(h: SymbolHistory): number | null {
  for (const a of h.annual) {
    if (a.income.sharesDiluted !== null && a.income.sharesDiluted > 0) {
      return a.income.sharesDiluted;
    }
  }
  return null;
}

// ─── SPY benchmark per window (PIT mode) ─────────────────────────────────

async function spyAnnualized(
  window: WindowSpec,
  panel: BandPanel,
  years: number,
): Promise<number | null> {
  try {
    const spy = await pullHistory("SPY", years, {
      cacheDir: "tmp/backtest-cache",
      refreshCache: false,
      mergeCache: false,
    });
    const decisions = panel.dates
      .slice(0, -1)
      .filter((d) => d.date >= window.start && d.date <= window.end);
    if (decisions.length === 0) return null;
    const first = decisions[0]!.date;
    const lastIdx = panel.dates.findIndex(
      (d) => d.date === decisions[decisions.length - 1]!.date,
    );
    const last = panel.dates[lastIdx + 1]?.date ?? decisions[decisions.length - 1]!.date;
    const entry = priceAtOrAfter(spy, first);
    const exit = priceAtOrAfter(spy, last);
    if (!entry || !exit) return null;
    return annualize(exit.close / entry.close - 1, yearsBetween(first, last));
  } catch {
    return null;
  }
}

// ─── Reporting ───────────────────────────────────────────────────────────

function pct(x: number | null, digits = 2): string {
  if (x === null || !Number.isFinite(x)) return "—";
  return `${(x * 100).toFixed(digits)}%`;
}

function marqueeTrace(sim: BandSimResult): string[] {
  const lines: string[] = [];
  for (const sym of MARQUEE) {
    const evs = sim.events.filter(
      (e) => e.symbol === sym && (e.kind === "policy-sell" || e.kind === "policy-buy"),
    );
    if (evs.length === 0) continue;
    lines.push(
      `    ${sym}: ${evs.map((e) => `${e.kind === "policy-sell" ? "SELL" : "BUY"} ${e.date}`).join(" → ")}`,
    );
  }
  return lines;
}

async function report(panel: BandPanel, windows: WindowSpec[], years: number): Promise<string> {
  const simPanel = toSimPanel(panel);
  const out: string[] = [];
  out.push(`# Exclusion-band experiment — ${panel.mode} mode`);
  out.push("");
  out.push(`Panel: ${panel.meta}; ${panel.dates.length} dates; built ${panel.builtAt}.`);
  out.push("");

  const sims = POLICIES.map((p) => simulateBand(simPanel, p));

  for (const window of windows) {
    out.push(`## Window: ${window.name} (${window.start} → ${window.end})`);
    out.push("");
    const holdAll: PolicyWindowMetrics = metricsFor(panel, window, {
      policy: { name: "hold-all", exitPct: 0, enterPct: 0 },
      heldByDate: new Map(
        panel.dates.map((d) => [d.date, new Set(d.rows.map((r) => r.s))]),
      ),
      events: [],
      policySells: 0,
      policyBuys: 0,
      reentries: 0,
      avgExcludedShare: 0,
    });
    const spy = panel.mode === "pit" ? await spyAnnualized(window, panel, years) : null;
    out.push(
      `Baselines: hold-all-eligible EW ${pct(holdAll.ewAnnualized)}/yr, CW ${pct(holdAll.cwAnnualized)}/yr` +
        (spy !== null ? `; SPY ${pct(spy)}/yr` : "") +
        ` (${holdAll.nDates} decision dates, ${holdAll.years.toFixed(2)}y)`,
    );
    out.push("");
    out.push(
      "| policy | excl names | excl cap | EW ann. | ΔEW vs hold-all | CW ann. | ΔCW | excluded-set EW | policy trades/yr | rebuys/yr |",
    );
    out.push("|---|---|---|---|---|---|---|---|---|---|");
    for (const sim of sims) {
      const m = metricsFor(panel, window, sim);
      out.push(
        `| ${m.policy} | ${pct(m.avgExcludedNameShare, 1)} | ${pct(m.avgExcludedCapShare, 1)} | ` +
          `${pct(m.ewAnnualized)} | ${pct(m.ewAnnualized - holdAll.ewAnnualized)} | ` +
          `${pct(m.cwAnnualized)} | ${pct(m.cwAnnualized - holdAll.cwAnnualized)} | ` +
          `${pct(m.excludedEwAnnualized)} | ${m.policyTradesPerYear.toFixed(1)} | ${m.reentriesPerYear.toFixed(1)} |`,
      );
    }
    out.push("");
  }

  out.push(`## Marquee-name policy trades (full panel)`);
  out.push("");
  for (const sim of sims) {
    const trace = marqueeTrace(sim);
    out.push(`  ${sim.policy.name}: ${sim.policySells} sells, ${sim.policyBuys} buys, ${sim.reentries} rebuys of previously-sold names`);
    out.push(...trace);
  }
  out.push("");
  return out.join("\n");
}

// ─── Main ────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const live = argv.includes("--live");
  const pit = argv.includes("--pit");
  const rebuild = argv.includes("--rebuild-panel");
  const yearsIdx = argv.indexOf("--years");
  const years = yearsIdx >= 0 ? parseInt(argv[yearsIdx + 1] ?? "12", 10) : 12;
  if (live === pit) {
    console.error("usage: backtest-band (--live | --pit) [--years N] [--rebuild-panel]");
    process.exit(2);
  }

  mkdirSync(resolve(process.cwd(), "tmp"), { recursive: true });
  const cachePath = resolve(
    process.cwd(),
    `tmp/band-${live ? "live" : "pit"}-panel.json`,
  );

  let panel: BandPanel;
  if (!rebuild && existsSync(cachePath)) {
    panel = JSON.parse(readFileSync(cachePath, "utf8")) as BandPanel;
    console.log(`using cached panel ${cachePath} (${panel.dates.length} dates, built ${panel.builtAt})`);
  } else {
    panel = live ? buildLivePanel() : await buildPitPanel(years);
    writeFileSync(cachePath, JSON.stringify(panel), "utf8");
    console.log(`panel written to ${cachePath}`);
  }

  const windows: WindowSpec[] = live
    ? [{ name: "archive span", start: "2000-01-01", end: "2099-01-01" }]
    : [
        { name: "pre-COVID", start: "2015-01-01", end: "2018-12-31" },
        { name: "COVID", start: "2019-01-01", end: "2022-12-31" },
        { name: "recent", start: "2023-01-01", end: "2099-01-01" },
        { name: "full", start: "2015-01-01", end: "2099-01-01" },
      ];

  const md = await report(panel, windows, years);
  const reportPath = resolve(
    process.cwd(),
    `tmp/band-report-${live ? "live" : "pit"}.md`,
  );
  writeFileSync(reportPath, md, "utf8");
  console.log(md);
  console.log(`report written to ${reportPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
