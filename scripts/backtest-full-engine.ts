#!/usr/bin/env tsx
/**
 * Full-engine backtest (2026-12-17). The app now shows, per stock, the
 * whole engine at a glance: production eligibility + ranking, a Value
 * dot (conservative fair-value tail p25 above price), a Trend dot
 * (10-month SMA and near-52-week-high gates both pass), and a
 * market-level Risk On/Off light. This backtest asks one question:
 * what did that combined entry read — each dot alone, both together,
 * and under the market light — say about forward outcomes on the PIT
 * panel? Research only — no production ranking, weights, or web-app
 * changes.
 *
 * ── PRE-REGISTRATION (frozen before any results were computed) ───────
 *
 * Panel: tmp/band-pit-panel.json exactly as rebuilt 2026-12-16 (144
 * PIT month-ends 2014-12-31 → 2026-11-30, PIT membership, 134
 * delisted recovered, production ranker DEFAULT_WEIGHTS, production
 * eligibility). No second panel. Prices: the same tmp/backtest-cache
 * daily charts (horizon 2026-12-15, refreshed for the trend-gate run);
 * NOT re-refreshed for this experiment.
 *
 * NEW INPUT — PIT fair-value sidecar (tmp/full-engine-fv-sidecar.json,
 * built by --build-fv): for every panel (date, symbol), the production
 * fairValueFor(subject, universeAtDate) evaluated on EDGAR-synthesized
 * point-in-time snapshots built by the SAME pipeline as the panel
 * itself (same caches, PIT membership, delisted recovery, split
 * threading, authoritative shares; cache-first, no network refresh).
 * Recorded per row: p25/median/p75, upsideToP25Pct, confidence, the
 * synthesized PIT price. The universe passed to fairValueFor is every
 * synthesizable member at the date (not only eligible rows), matching
 * production and scripts/backtest.ts.
 *
 * Signals per (date, name) — SHIPPED SEMANTICS, mirrored by the tested
 * pure functions in packages/ranking/src/backtest/engine-signals.ts:
 *   VALUE  = upsideToP25Pct > 0 (ties red, matching valueSignalFor);
 *            null when fairValueFor returns no range.
 *   TREND  = shipped computeStockTrend combine of
 *              G1m: price ≥ 10-month SMA of month-end closes (ties
 *                   pass; at month-end panel dates the app's
 *                   current-partial-month convention coincides), and
 *              G3:  price ≥ 0.75 × trailing 12-month daily-close high
 *                   (ties pass);
 *            fail if either leg false, pass if both true, else null.
 *   ENGINE = both dots green (the app's attractive-entry read): fail
 *            if either dot red, pass if both green, else null.
 *   REGIME = market light (context only, evaluated once per date, so
 *            no within-date contrast exists and it gets NO verdict
 *            cell): SPY daily raw close strictly above the mean of its
 *            trailing 200 completed closes (ties off — shipped
 *            computeMarketRegime rule; SPY proxies ^GSPC, stated
 *            deviation).
 *   Gate bases: G1m/G3 on split-adjusted RAW closes (price basis);
 *   forward returns on dividend-adjusted closes — identical to the
 *   trend-gate experiment.
 *
 * Stated deviations from the app (anticipated): the backtest G3 high
 * is the trailing 12-month DAILY-CLOSE high (the app uses Yahoo's
 * intraday 52-week high → the live gate is marginally stricter); the
 * sidecar's EDGAR cache may hold filings newer than the panel build's
 * (PIT filing-date discipline makes this immaterial outside
 * restatements); VALUE uses the synthesized month-boundary price while
 * the trend gates read the daily chart bar at the same date (same
 * close, different storage).
 *
 * Populations at every panel date:
 *   eligible — every panel row (production eligibility). VERDICT
 *              population.
 *   topq     — top max(1, round(0.20·n)) by composite, ties broken by
 *              symbol ascending (context, as in the trend-gate run).
 *
 * Comparisons (the 5 pre-registered cells; verdicts on eligible):
 *   E1 ENGINE    — both-green vs rest, the HEADLINE cell: the entry
 *                  condition the app presents.
 *   E2 VALUE     — the Value dot alone. Prior: the p25 gate has shown
 *                  no return edge in five measurements; its TAIL
 *                  behavior is the new measurement here. Expectation
 *                  stated up front: Δtail12 ≈ 0 or negative (cheap =
 *                  beaten down; the dot is framing, not safety).
 *   E3 TREND     — the shipped composite Trend dot (G1m ∧ G3).
 *                  Expectation: supported, like its parent gates.
 *   E4 TREND within VALUE-green — the feature's design claim: among
 *                  cheap names, the trend dot separates the disasters.
 *   E5 VALUE within TREND-pass  — does the value dot add anything
 *                  once the trend gate passes? Expectation: no (FV
 *                  no-edge), measured honestly.
 * Signal nulls are EXCLUDED from a comparison (house convention). For
 * E1 one extra robustness line reports the practical variant
 * (null dots counted as not-both-green); it carries no verdict.
 *
 * Outcomes, statistics, windows, robustness: IDENTICAL to
 * scripts/backtest-trend-gate.ts — fwd12/fwd36 total-return outcomes
 * (entry ≤14d after signal, delisted marked at last print, incomplete
 * windows excluded), tail12 = fwd12 < −25%, trough12 = min raw close
 * over 12m > 35% under the signal price; per-date-averaged pass-vs-
 * fail differences with MIN_SIDE 5 per side; windows full / pre-COVID
 * (2015-01→2018-12) / COVID (2019-01→2022-12) / recent (2023-01→);
 * [1%,99%] per-group outcome trimming; dual cluster bootstraps (by
 * date, by symbol; 1000 resamples); within-date shuffled-label nulls
 * (runShuffleNull, 1000 iterations, pass rate preserved per date);
 * seeded mulberry32 (seed 1) throughout.
 *
 * FDR: 5 comparisons × 2 populations × 4 outcomes (Δtail12, Δtrough,
 * Δexcess12, Δexcess36) = 40 cells; survivor = tail/trough Δ above the
 * null 95th percentile (one-sided) or |Δexcess| above the 95th
 * percentile of |null| (two-sided). Expected by chance 2.0; ratio >5
 * real-signal, >2 marginal, else noise.
 *
 * Verdict rule — a comparison is SUPPORTED only if ALL hold on the
 * eligible population over the full window (same bar as the
 * trend-gate experiment):
 *   (a) Δtail12 ≥ +3.0 pp and both bootstrap CIs exclude zero,
 *   (b) Δtail12 has the same sign in ≥2 of the 3 regime windows,
 *   (c) per-date-averaged mean excess12 of passing names ≥ failing
 *       names − 1.0 pp,
 *   (d) Δtail12 exceeds the 95th percentile of its shuffled null,
 *   (e) the trimmed Δtail12 is still ≥ +3.0 pp and trimmed (c) holds.
 * Anything else is NOT SUPPORTED. E1 is the headline verdict; E2/E3
 * attribute it; E4/E5 are the interaction claims. This block is
 * frozen; results do not edit it.
 *
 * Context sections (no verdicts): portfolio view on the panel's own
 * 1-month legs (EW, leg-breadth floor of 10 finite-return rows as
 * amended in the trend-gate run) for ungated / VALUE / TREND / ENGINE
 * / the four dot quadrants, with SPY compounded over the same legs;
 * a REGIME overlay portfolio (hold the ENGINE basket on risk-on legs,
 * else 0% cash — cash yield deliberately omitted, stated); a
 * date-level regime split of ENGINE-pass and all-eligible outcomes
 * (risk-on vs risk-off signal dates); the last panel date's quadrant
 * counts as a descriptive current-day readout.
 *
 * Any amendment forced by the data gets disclosed in the findings doc
 * exactly like the trend-gate run's leg-breadth amendment.
 *
 * ── Usage ────────────────────────────────────────────────────────────
 *   npx tsx --max-old-space-size=8192 scripts/backtest-full-engine.ts --build-fv
 *   npm run backtest-full-engine -- [--iterations 1000] [--seed 1]
 * Full tables → tmp/full-engine-report.md; findings doc curated
 * separately under docs/.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { CompanySnapshot } from "@stockrank/core";
import { fairValueFor } from "@stockrank/ranking";
import {
  bootstrapMeanCi,
  mulberry32,
  quantileSorted,
  type Interval,
} from "../packages/ranking/src/stats.js";
import { runShuffleNull, nullPercentile } from "../packages/ranking/src/backtest/shuffle-null.js";
import {
  gateNearHigh,
  gateTrendMonthlySma,
  lastCloseAtOrBefore,
  type TrendBar,
  shiftMonths,
} from "../packages/ranking/src/backtest/trend-gates.js";
import {
  engineSignal,
  trendState,
  valueSignal,
} from "../packages/ranking/src/backtest/engine-signals.js";
import { pullHistory, type SymbolHistory } from "./backtest.js";
import { loadSp500Universe } from "../packages/data/src/universe/loader.js";
import { loadHistoryArtifact } from "../packages/data/src/universe/wikipedia-history-cache.js";
import {
  buildMembershipHistory,
  membersAt,
} from "../packages/data/src/universe/wikipedia-history.js";
import { extractDelistedSymbols } from "../packages/data/src/universe/delisted-symbols.js";
import {
  EdgarNotFoundError,
  fetchCompanyFacts,
  synthesizeSnapshotAt,
  type SymbolProfile,
} from "../packages/data/src/edgar/index.js";
import type { EdgarCompanyFacts } from "../packages/data/src/edgar/types.js";
import type { HistoricalBar } from "../packages/data/src/edgar/mapper.js";

// ─── Panel + sidecar shapes ──────────────────────────────────────────────

type PanelRow = { s: string; c: number; mc: number; r: number };
type BandPanelDate = { date: string; rows: PanelRow[] };
type BandPanel = { mode: string; builtAt: string; meta: string; dates: BandPanelDate[] };

type FvRow = {
  s: string;
  /** Synthesized PIT price (unadjusted basis). */
  price: number | null;
  p25: number | null;
  median: number | null;
  p75: number | null;
  /** fairValueFor's own upsideToP25Pct (percent). */
  up: number | null;
  conf: string | null;
};
type FvSidecarDate = { date: string; synthesized: number; rows: FvRow[] };
type FvSidecar = {
  builtAt: string;
  panelBuiltAt: string;
  meta: string;
  dates: FvSidecarDate[];
};

const PANEL_PATH = "tmp/band-pit-panel.json";
const SIDECAR_PATH = "tmp/full-engine-fv-sidecar.json";
const CACHE_DIR = "tmp/backtest-cache";

type WindowSpec = { name: string; start: string; end: string };
const WINDOWS: WindowSpec[] = [
  { name: "full", start: "2015-01-01", end: "2099-01-01" },
  { name: "pre-COVID", start: "2015-01-01", end: "2018-12-31" },
  { name: "COVID", start: "2019-01-01", end: "2022-12-31" },
  { name: "recent", start: "2023-01-01", end: "2099-01-01" },
];
const REGIMES = ["pre-COVID", "COVID", "recent"];

const MIN_SIDE = 5;
const TAIL_CUT = -0.25;
const TROUGH_CUT = -0.35;

type CompKey = "E1" | "E2" | "E3" | "E4" | "E5";
const COMPS: CompKey[] = ["E1", "E2", "E3", "E4", "E5"];
const COMP_LABEL: Record<CompKey, string> = {
  E1: "ENGINE (both dots green)",
  E2: "VALUE dot (p25 upside > 0)",
  E3: "TREND dot (G1m ∧ G3)",
  E4: "TREND within VALUE-green",
  E5: "VALUE within TREND-pass",
};
type PopKey = "eligible" | "topq";
const POPS: PopKey[] = ["eligible", "topq"];
type OutcomeKey = "dTail12" | "dTrough" | "dEx12" | "dEx36";
const OUTCOMES: OutcomeKey[] = ["dTail12", "dTrough", "dEx12", "dEx36"];

// ─── Phase A: build the PIT fair-value sidecar ───────────────────────────

type SlimBar = { date: string; close: number; closeUnadjusted: number; high: number | null; low: number | null };
type SlimHistory = {
  symbol: string;
  meta: SymbolHistory["meta"];
  splits: SymbolHistory["splits"];
  authoritativeShares: number | null;
  prices: SlimBar[];
};

function currentAuthoritativeShares(h: SymbolHistory): number | null {
  for (const a of h.annual) {
    if (a.income.sharesDiluted !== null && a.income.sharesDiluted > 0) {
      return a.income.sharesDiluted;
    }
  }
  return null;
}

/** Month-boundary slimming — same as backtest-band.ts (full daily
 * histories for 600+ names blow the heap; synthesis only needs
 * month-boundary prices). */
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

async function buildFvSidecar(panel: BandPanel): Promise<void> {
  const years = 12; // matches the panel build's horizon
  const universe = await loadSp500Universe();
  const symbols: string[] = universe.map((e) => e.symbol);

  console.log(`fv: pulling chart history for ${symbols.length} symbols (cache-first)...`);
  const histories = new Map<string, SlimHistory>();
  let pulled = 0;
  for (const sym of symbols) {
    try {
      const h = await pullHistory(sym, years, {
        cacheDir: CACHE_DIR,
        refreshCache: false,
        mergeCache: false,
      });
      histories.set(sym, slimHistory(h));
    } catch (err) {
      console.warn(`  ${sym}: pull failed — ${err instanceof Error ? err.message.slice(0, 100) : err}`);
    }
    pulled += 1;
    if (pulled % 100 === 0) console.log(`  ${pulled}/${symbols.length}`);
  }

  console.log("fv: loading EDGAR fundamentals...");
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

  console.log("fv: loading point-in-time membership + delisted...");
  const artifact = await loadHistoryArtifact({ refresh: false });
  const membership = buildMembershipHistory(artifact.currentConstituents, artifact.changes);
  const delisted = extractDelistedSymbols(artifact.changes, artifact.currentConstituents);
  let delistedRecovered = 0;
  for (const d of delisted) {
    let chartOk = false;
    try {
      const h = await pullHistory(d.ticker, years, {
        cacheDir: CACHE_DIR,
        refreshCache: false,
        mergeCache: false,
      });
      if (h.prices.length > 0) {
        histories.set(d.ticker, slimHistory(h));
        chartOk = true;
      }
    } catch {
      /* most delisted names have no chart — quiet skip */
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
  console.log(`  delisted: ${delistedRecovered}/${delisted.length} recovered`);

  const dates: FvSidecarDate[] = [];
  let subjectCount = 0;
  let subjectMissing = 0;
  for (const pd of panel.dates) {
    const date = pd.date;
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
      const snap = synthesizeSnapshotAt(facts, bars, date, profile, { splits: h.splits });
      if (snap) companies.push(snap);
    }
    const bySym = new Map(companies.map((c) => [c.symbol, c]));
    const rows: FvRow[] = pd.rows.map((r) => {
      const subject = bySym.get(r.s);
      subjectCount += 1;
      if (!subject) {
        subjectMissing += 1;
        return { s: r.s, price: null, p25: null, median: null, p75: null, up: null, conf: null };
      }
      const fv = fairValueFor(subject, companies);
      return {
        s: r.s,
        price: subject.quote.price,
        p25: fv.range?.p25 ?? null,
        median: fv.range?.median ?? null,
        p75: fv.range?.p75 ?? null,
        up: fv.upsideToP25Pct,
        conf: fv.range ? fv.confidence : null,
      };
    });
    dates.push({ date, synthesized: companies.length, rows });
    const withRange = rows.filter((r) => r.p25 !== null).length;
    console.log(`  ${date}: ${companies.length} synthesized; fv for ${withRange}/${rows.length} panel rows`);
  }

  const sidecar: FvSidecar = {
    builtAt: new Date().toISOString(),
    panelBuiltAt: panel.builtAt,
    meta: `PIT fairValueFor on EDGAR-synthesized snapshots; universe = synthesizable members per date; subjects = panel rows (${subjectMissing}/${subjectCount} unsynthesizable)`,
    dates,
  };
  writeFileSync(resolve(process.cwd(), SIDECAR_PATH), JSON.stringify(sidecar), "utf8");
  console.log(`sidecar written to ${SIDECAR_PATH} (${subjectMissing}/${subjectCount} subjects unsynthesizable)`);
}

// ─── Chart cache access (verbatim from backtest-trend-gate.ts) ───────────

type Bar = { date: string; adj: number; raw: number };
type RawQuote = { date: Date | string; close: number | null; adjclose?: number | null };
type RawChart = { quotes?: RawQuote[] };

function isoOf(d: Date | string): string {
  return d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10);
}

function loadBars(symbol: string): Bar[] | null {
  const path = resolve(CACHE_DIR, symbol, "chart.json");
  if (!existsSync(path)) return null;
  const raw = JSON.parse(readFileSync(path, "utf8")) as RawChart;
  const out: Bar[] = [];
  for (const q of raw.quotes ?? []) {
    if (q.close == null && q.adjclose == null) continue;
    const adj = q.adjclose ?? q.close!;
    const rawClose = q.close ?? q.adjclose!;
    if (!(adj > 0) || !(rawClose > 0)) continue;
    out.push({ date: isoOf(q.date), adj, raw: rawClose });
  }
  out.sort((a, b) => (a.date < b.date ? -1 : 1));
  const dedup: Bar[] = [];
  for (const b of out) {
    if (dedup.length > 0 && dedup[dedup.length - 1]!.date === b.date) dedup[dedup.length - 1] = b;
    else dedup.push(b);
  }
  return dedup;
}

function lowerBound(bars: Bar[], iso: string): number {
  let lo = 0;
  let hi = bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid]!.date < iso) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function shiftDays(iso: string, n: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
}

function dayDiff(aIso: string, bIso: string): number {
  return (Date.parse(`${bIso}T00:00:00Z`) - Date.parse(`${aIso}T00:00:00Z`)) / 86400000;
}

// ─── Market regime series (shipped rule on SPY, context only) ────────────

/** riskOn per panel date: last SPY raw close at/before the date
 * strictly above the mean of the trailing 200 completed closes
 * (ties off — computeMarketRegime semantics); null with <200 closes
 * or when the newest close sits more than 7 days before the date
 * (stale series must read unknown, never a frozen state). */
function buildRegimeByDate(panelDates: string[]): Map<string, boolean | null> {
  const bars = loadBars("SPY");
  const out = new Map<string, boolean | null>();
  if (!bars || bars.length === 0) {
    for (const d of panelDates) out.set(d, null);
    return out;
  }
  const prefix: number[] = [0];
  for (const b of bars) prefix.push(prefix[prefix.length - 1]! + b.raw);
  for (const d of panelDates) {
    const idx = lowerBound(bars, shiftDays(d, 1)) - 1; // last bar ≤ d
    if (idx < 199 || dayDiff(bars[idx]!.date, d) > 7) {
      out.set(d, null);
      continue;
    }
    const last = bars[idx]!.raw;
    const sma = (prefix[idx + 1]! - prefix[idx + 1 - 200]!) / 200;
    out.set(d, last > sma);
  }
  return out;
}

// ─── Observations ────────────────────────────────────────────────────────

type Obs = {
  date: string;
  sym: string;
  topq: boolean;
  value: boolean | null;
  trend: boolean | null;
  engine: boolean | null;
  fwd12: number | null;
  fwd36: number | null;
  trough12: number | null;
};

function buildObservations(
  panel: BandPanel,
  sidecar: FvSidecar,
): { obs: Obs[]; missingCharts: string[]; globalMax: string; fvCoverage: number } {
  const upByDateSym = new Map<string, number | null>();
  for (const d of sidecar.dates) {
    for (const r of d.rows) upByDateSym.set(`${d.date}|${r.s}`, r.up);
  }

  const symbols = new Set<string>();
  for (const d of panel.dates) for (const r of d.rows) symbols.add(r.s);

  const topqByDate = new Map<string, Set<string>>();
  for (const d of panel.dates) {
    const sorted = [...d.rows].sort((a, b) => b.c - a.c || (a.s < b.s ? -1 : 1));
    const k = Math.max(1, Math.round(0.2 * sorted.length));
    topqByDate.set(d.date, new Set(sorted.slice(0, k).map((r) => r.s)));
  }
  const datesBySymbol = new Map<string, string[]>();
  for (const d of panel.dates) {
    for (const r of d.rows) {
      let arr = datesBySymbol.get(r.s);
      if (!arr) {
        arr = [];
        datesBySymbol.set(r.s, arr);
      }
      arr.push(d.date);
    }
  }

  let globalMax = "0000-00-00";
  const barsBySymbol = new Map<string, Bar[]>();
  const missingCharts: string[] = [];
  for (const sym of symbols) {
    const bars = loadBars(sym);
    if (!bars || bars.length === 0) {
      missingCharts.push(sym);
      continue;
    }
    barsBySymbol.set(sym, bars);
    const last = bars[bars.length - 1]!.date;
    if (last > globalMax) globalMax = last;
  }
  const incompleteCutoff = shiftDays(globalMax, -7);

  let fvKnown = 0;
  const obs: Obs[] = [];
  for (const [sym, dates] of datesBySymbol) {
    const bars = barsBySymbol.get(sym);
    if (!bars) continue;
    const lastBar = bars[bars.length - 1]!;
    for (const d of dates) {
      const lo = lowerBound(bars, shiftDays(d, -450));
      const hi = lowerBound(bars, shiftDays(d, 1));
      const win = bars.slice(lo, hi);
      const rawWin: TrendBar[] = win.map((b) => ({ date: b.date, close: b.raw }));

      const entryIdx = lowerBound(bars, d);
      const entry = bars[entryIdx];
      const entryOk = entry && dayDiff(d, entry.date) <= 14;
      const signal = lastCloseAtOrBefore(rawWin, d);

      const fwdAt = (months: number): number | null => {
        if (!entryOk) return null;
        const target = shiftMonths(d, months);
        const exitIdx = lowerBound(bars, target);
        const exit = bars[exitIdx];
        if (exit) return exit.adj / entry!.adj - 1;
        if (target > incompleteCutoff) return null;
        return lastBar.adj / entry!.adj - 1;
      };
      const fwd12 = fwdAt(12);
      const fwd36 = fwdAt(36);

      let trough12: number | null = null;
      if (entryOk && signal && fwd12 !== null) {
        const target = shiftMonths(d, 12);
        const end = lowerBound(bars, shiftDays(target, 1));
        let min = Infinity;
        for (let i = entryIdx; i < end; i += 1) {
          const v = bars[i]!.raw;
          if (v < min) min = v;
        }
        if (Number.isFinite(min)) trough12 = min / signal.close - 1;
      }

      const up = upByDateSym.get(`${d}|${sym}`) ?? null;
      const value = valueSignal(up);
      if (value !== null) fvKnown += 1;
      const trend = trendState(gateTrendMonthlySma(rawWin, d), gateNearHigh(rawWin, d));
      obs.push({
        date: d,
        sym,
        topq: topqByDate.get(d)!.has(sym),
        value,
        trend,
        engine: engineSignal(value, trend),
        fwd12,
        fwd36,
        trough12,
      });
    }
  }

  return { obs, missingCharts, globalMax, fvCoverage: obs.length > 0 ? fvKnown / obs.length : 0 };
}

function inPop(o: Obs, pop: PopKey): boolean {
  return pop === "eligible" || o.topq;
}

type Comparison = {
  key: CompKey;
  filter: (o: Obs) => boolean;
  signal: (o: Obs) => boolean | null;
};
const COMPARISONS: Comparison[] = [
  { key: "E1", filter: () => true, signal: (o) => o.engine },
  { key: "E2", filter: () => true, signal: (o) => o.value },
  { key: "E3", filter: () => true, signal: (o) => o.trend },
  { key: "E4", filter: (o) => o.value === true, signal: (o) => o.trend },
  { key: "E5", filter: (o) => o.trend === true, signal: (o) => o.value },
];

// ─── Per-comparison population means (signal-blind) for excess ───────────

type CompMeans = Map<string, { m12: number | null; m36: number | null }>;

function compMeans(obs: Obs[], comp: Comparison, pop: PopKey): CompMeans {
  const acc = new Map<string, { s12: number; n12: number; s36: number; n36: number }>();
  for (const o of obs) {
    if (!inPop(o, pop) || !comp.filter(o)) continue;
    let a = acc.get(o.date);
    if (!a) {
      a = { s12: 0, n12: 0, s36: 0, n36: 0 };
      acc.set(o.date, a);
    }
    if (o.fwd12 !== null) {
      a.s12 += o.fwd12;
      a.n12 += 1;
    }
    if (o.fwd36 !== null) {
      a.s36 += o.fwd36;
      a.n36 += 1;
    }
  }
  const out: CompMeans = new Map();
  for (const [date, a] of acc) {
    out.set(date, {
      m12: a.n12 > 0 ? a.s12 / a.n12 : null,
      m36: a.n36 > 0 ? a.s36 / a.n36 : null,
    });
  }
  return out;
}

// ─── Cell statistics (verbatim machinery from backtest-trend-gate.ts) ────

type SideRow = { date: string; sym: string; pass: boolean; fwd12: number | null; fwd36: number | null; trough12: number | null; ex12: number | null; ex36: number | null };

function comparisonRows(obs: Obs[], comp: Comparison, pop: PopKey): SideRow[] {
  const means = compMeans(obs, comp, pop);
  const rows: SideRow[] = [];
  for (const o of obs) {
    if (!inPop(o, pop) || !comp.filter(o)) continue;
    const pass = comp.signal(o);
    if (pass === null) continue;
    const m = means.get(o.date);
    rows.push({
      date: o.date,
      sym: o.sym,
      pass,
      fwd12: o.fwd12,
      fwd36: o.fwd36,
      trough12: o.trough12,
      ex12: o.fwd12 !== null && m?.m12 != null ? o.fwd12 - m.m12 : null,
      ex36: o.fwd36 !== null && m?.m36 != null ? o.fwd36 - m.m36 : null,
    });
  }
  return rows;
}

type PerDate = { dTail12: number[]; dTrough: number[]; dEx12: number[]; dEx36: number[] };

type CellStats = {
  nObs: number;
  coverage: number;
  nDates12: number;
  tailPass: number | null;
  tailFail: number | null;
  dTail12: number | null;
  nDatesTr: number;
  troughPass: number | null;
  troughFail: number | null;
  dTrough: number | null;
  nDatesEx12: number;
  ex12Pass: number | null;
  ex12Fail: number | null;
  dEx12: number | null;
  medEx12Pass: number | null;
  medEx12Fail: number | null;
  nDatesEx36: number;
  ex36Pass: number | null;
  ex36Fail: number | null;
  dEx36: number | null;
  medEx36Pass: number | null;
  medEx36Fail: number | null;
  perDate: PerDate;
};

function meanOf(xs: number[]): number | null {
  return xs.length > 0 ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
}

function medianOf(xs: number[]): number | null {
  if (xs.length === 0) return null;
  return quantileSorted([...xs].sort((a, b) => a - b), 0.5);
}

function cellStats(rows: SideRow[], window: WindowSpec): CellStats {
  const inWin = rows.filter((r) => r.date >= window.start && r.date <= window.end);
  const byDate = new Map<string, SideRow[]>();
  for (const r of inWin) {
    let arr = byDate.get(r.date);
    if (!arr) {
      arr = [];
      byDate.set(r.date, arr);
    }
    arr.push(r);
  }

  const perDate: PerDate = { dTail12: [], dTrough: [], dEx12: [], dEx36: [] };
  const tailP: number[] = [];
  const tailF: number[] = [];
  const trP: number[] = [];
  const trF: number[] = [];
  const exP: number[] = [];
  const exF: number[] = [];
  const ex36P: number[] = [];
  const ex36F: number[] = [];
  const pooledEx12P: number[] = [];
  const pooledEx12F: number[] = [];
  const pooledEx36P: number[] = [];
  const pooledEx36F: number[] = [];
  const covShares: number[] = [];

  for (const [, dayRows] of byDate) {
    let passCount = 0;
    const p12: number[] = [];
    const f12: number[] = [];
    const pTr: number[] = [];
    const fTr: number[] = [];
    const pEx: number[] = [];
    const fEx: number[] = [];
    const pEx36: number[] = [];
    const fEx36: number[] = [];
    for (const r of dayRows) {
      if (r.pass) passCount += 1;
      if (r.fwd12 !== null) (r.pass ? p12 : f12).push(r.fwd12);
      if (r.trough12 !== null) (r.pass ? pTr : fTr).push(r.trough12);
      if (r.ex12 !== null) (r.pass ? pEx : fEx).push(r.ex12);
      if (r.ex36 !== null) (r.pass ? pEx36 : fEx36).push(r.ex36);
    }
    covShares.push(passCount / dayRows.length);
    if (p12.length >= MIN_SIDE && f12.length >= MIN_SIDE) {
      const tp = p12.filter((v) => v < TAIL_CUT).length / p12.length;
      const tf = f12.filter((v) => v < TAIL_CUT).length / f12.length;
      tailP.push(tp);
      tailF.push(tf);
      perDate.dTail12.push(tf - tp);
    }
    if (pTr.length >= MIN_SIDE && fTr.length >= MIN_SIDE) {
      const tp = pTr.filter((v) => v < TROUGH_CUT).length / pTr.length;
      const tf = fTr.filter((v) => v < TROUGH_CUT).length / fTr.length;
      trP.push(tp);
      trF.push(tf);
      perDate.dTrough.push(tf - tp);
    }
    if (pEx.length >= MIN_SIDE && fEx.length >= MIN_SIDE) {
      const mp = pEx.reduce((a, b) => a + b, 0) / pEx.length;
      const mf = fEx.reduce((a, b) => a + b, 0) / fEx.length;
      exP.push(mp);
      exF.push(mf);
      perDate.dEx12.push(mp - mf);
      pooledEx12P.push(...pEx);
      pooledEx12F.push(...fEx);
    }
    if (pEx36.length >= MIN_SIDE && fEx36.length >= MIN_SIDE) {
      const mp = pEx36.reduce((a, b) => a + b, 0) / pEx36.length;
      const mf = fEx36.reduce((a, b) => a + b, 0) / fEx36.length;
      ex36P.push(mp);
      ex36F.push(mf);
      perDate.dEx36.push(mp - mf);
      pooledEx36P.push(...pEx36);
      pooledEx36F.push(...fEx36);
    }
  }

  return {
    nObs: inWin.length,
    coverage: meanOf(covShares) ?? 0,
    nDates12: perDate.dTail12.length,
    tailPass: meanOf(tailP),
    tailFail: meanOf(tailF),
    dTail12: meanOf(perDate.dTail12),
    nDatesTr: perDate.dTrough.length,
    troughPass: meanOf(trP),
    troughFail: meanOf(trF),
    dTrough: meanOf(perDate.dTrough),
    nDatesEx12: perDate.dEx12.length,
    ex12Pass: meanOf(exP),
    ex12Fail: meanOf(exF),
    dEx12: meanOf(perDate.dEx12),
    medEx12Pass: medianOf(pooledEx12P),
    medEx12Fail: medianOf(pooledEx12F),
    nDatesEx36: perDate.dEx36.length,
    ex36Pass: meanOf(ex36P),
    ex36Fail: meanOf(ex36F),
    dEx36: meanOf(perDate.dEx36),
    medEx36Pass: medianOf(pooledEx36P),
    medEx36Fail: medianOf(pooledEx36F),
    perDate,
  };
}

function trimmedRows(rows: SideRow[], window: WindowSpec, pick: (r: SideRow) => number | null): SideRow[] {
  const inWin = rows.filter((r) => r.date >= window.start && r.date <= window.end);
  const bounds = new Map<string, { lo: number; hi: number }>();
  for (const pass of [true, false]) {
    const vals = inWin.filter((r) => r.pass === pass).map(pick).filter((v): v is number => v !== null).sort((a, b) => a - b);
    if (vals.length >= 50) {
      bounds.set(String(pass), { lo: quantileSorted(vals, 0.01), hi: quantileSorted(vals, 0.99) });
    }
  }
  return inWin.filter((r) => {
    const v = pick(r);
    if (v === null) return true;
    const b = bounds.get(String(r.pass));
    if (!b) return true;
    return v >= b.lo && v <= b.hi;
  });
}

function statOf(s: CellStats, outcome: OutcomeKey): number | null {
  return outcome === "dTail12" ? s.dTail12 : outcome === "dTrough" ? s.dTrough : outcome === "dEx12" ? s.dEx12 : s.dEx36;
}

function bootstrapBySymbolCis(
  rows: SideRow[],
  window: WindowSpec,
  resamples: number,
  seed: number,
): Record<OutcomeKey, Interval | null> {
  const empty: Record<OutcomeKey, Interval | null> = { dTail12: null, dTrough: null, dEx12: null, dEx36: null };
  const bySym = new Map<string, SideRow[]>();
  for (const r of rows) {
    if (r.date < window.start || r.date > window.end) continue;
    let arr = bySym.get(r.sym);
    if (!arr) {
      arr = [];
      bySym.set(r.sym, arr);
    }
    arr.push(r);
  }
  const groups = [...bySym.values()];
  if (groups.length < 10) return empty;
  const rng = mulberry32(seed);
  const stats: Record<OutcomeKey, number[]> = { dTail12: [], dTrough: [], dEx12: [], dEx36: [] };
  for (let i = 0; i < resamples; i += 1) {
    const sample: SideRow[] = [];
    for (let j = 0; j < groups.length; j += 1) {
      const g = groups[Math.floor(rng() * groups.length)]!;
      for (const r of g) sample.push(r);
    }
    const s = cellStats(sample, window);
    for (const o of OUTCOMES) {
      const v = statOf(s, o);
      if (v !== null) stats[o].push(v);
    }
  }
  const out = { ...empty };
  for (const o of OUTCOMES) {
    const arr = stats[o];
    if (arr.length < resamples * 0.5) continue;
    arr.sort((a, b) => a - b);
    out[o] = { lo: quantileSorted(arr, 0.025), hi: quantileSorted(arr, 0.975) };
  }
  return out;
}

type NullDists = Record<OutcomeKey, number[]>;

function shuffledNull(rows: SideRow[], window: WindowSpec, iterations: number, seed: number): NullDists {
  const inWin = rows.filter((r) => r.date >= window.start && r.date <= window.end);
  const pooled = runShuffleNull(
    inWin,
    (r) => r.date,
    (r) => (r.pass ? 1 : 0),
    (r, v) => ({ ...r, pass: v === 1 }),
    (shuffled) => {
      const s = cellStats(shuffled, window);
      const out = new Map<string, number[]>();
      if (s.dTail12 !== null) out.set("dTail12", [s.dTail12]);
      if (s.dTrough !== null) out.set("dTrough", [s.dTrough]);
      if (s.dEx12 !== null) out.set("dEx12", [s.dEx12]);
      if (s.dEx36 !== null) out.set("dEx36", [s.dEx36]);
      return out;
    },
    { iterations, seed },
  );
  const get = (k: OutcomeKey): number[] => (pooled.get(k) ?? []).sort((a, b) => a - b);
  return { dTail12: get("dTail12"), dTrough: get("dTrough"), dEx12: get("dEx12"), dEx36: get("dEx36") };
}

function percentileOf(sortedAsc: number[], value: number): number {
  if (sortedAsc.length === 0) return NaN;
  let n = 0;
  for (const v of sortedAsc) if (v < value) n += 1;
  return n / sortedAsc.length;
}

// ─── Portfolio view (panel legs; trend-gate machinery + leg capture) ─────

type PortfolioStats = {
  nLegs: number;
  nEmptyLegs: number;
  annReturn: number | null;
  annVol: number | null;
  maxDrawdown: number | null;
  avgMonthlyTurnover: number | null;
  avgCount: number;
  legSpans: Array<{ start: string; end: string }>;
};

function portfolioView(
  panel: BandPanel,
  window: WindowSpec,
  inPopFn: (date: string, sym: string) => boolean,
  passFn?: (date: string, sym: string) => boolean,
  cashWhen?: (date: string) => boolean,
): PortfolioStats {
  const legs: number[] = [];
  const legSpans: Array<{ start: string; end: string }> = [];
  let nEmptyLegs = 0;
  let firstDate: string | null = null;
  let lastDate: string | null = null;
  let prevSet: Set<string> | null = null;
  const turnovers: number[] = [];
  const counts: number[] = [];
  for (let i = 0; i < panel.dates.length - 1; i += 1) {
    const d = panel.dates[i]!;
    if (d.date < window.start || d.date > window.end) continue;
    const popRows = d.rows.filter((r) => inPopFn(d.date, r.s) && Number.isFinite(r.r));
    if (popRows.length < 10) continue; // leg-breadth floor (trend-gate amendment)
    const cash = cashWhen ? cashWhen(d.date) : false;
    const members = cash ? [] : passFn ? popRows.filter((r) => passFn(d.date, r.s)) : popRows;
    const set = new Set(members.map((r) => r.s));
    counts.push(set.size);
    if (prevSet) {
      const adds = [...set].filter((s) => !prevSet!.has(s)).length;
      const drops = [...prevSet].filter((s) => !set.has(s)).length;
      const avgSize = (set.size + prevSet.size) / 2;
      if (avgSize > 0) turnovers.push((adds + drops) / 2 / avgSize);
    }
    prevSet = set;
    if (members.length === 0 && !cash) {
      nEmptyLegs += 1;
      continue;
    }
    if (firstDate === null) firstDate = d.date;
    lastDate = panel.dates[i + 1]!.date;
    legSpans.push({ start: d.date, end: panel.dates[i + 1]!.date });
    legs.push(cash ? 0 : members.reduce((a, r) => a + r.r, 0) / members.length);
  }
  if (legs.length === 0 || !firstDate || !lastDate) {
    return { nLegs: 0, nEmptyLegs, annReturn: null, annVol: null, maxDrawdown: null, avgMonthlyTurnover: null, avgCount: 0, legSpans: [] };
  }
  let cum = 1;
  let peak = 1;
  let maxDd = 0;
  for (const leg of legs) {
    cum *= 1 + leg;
    if (cum > peak) peak = cum;
    const dd = cum / peak - 1;
    if (dd < maxDd) maxDd = dd;
  }
  const years = (Date.parse(`${lastDate}T00:00:00Z`) - Date.parse(`${firstDate}T00:00:00Z`)) / (365.25 * 24 * 3600 * 1000);
  const meanLeg = legs.reduce((a, b) => a + b, 0) / legs.length;
  const varLeg = legs.reduce((a, b) => a + (b - meanLeg) ** 2, 0) / Math.max(1, legs.length - 1);
  return {
    nLegs: legs.length,
    nEmptyLegs,
    annReturn: years > 0 ? Math.pow(cum, 1 / years) - 1 : null,
    annVol: Math.sqrt(varLeg) * Math.sqrt(12),
    maxDrawdown: maxDd,
    avgMonthlyTurnover: meanOf(turnovers),
    avgCount: counts.length > 0 ? counts.reduce((a, b) => a + b, 0) / counts.length : 0,
    legSpans,
  };
}

/** SPY total-return compounded over the SAME legs a portfolio traded. */
function spyOverLegs(legSpans: Array<{ start: string; end: string }>): number | null {
  if (legSpans.length === 0) return null;
  const bars = loadBars("SPY");
  if (!bars || bars.length === 0) return null;
  let cum = 1;
  for (const { start, end } of legSpans) {
    const e = bars[lowerBound(bars, start)];
    const x = bars[lowerBound(bars, end)];
    if (!e || !x) return null;
    cum *= x.adj / e.adj;
  }
  const years =
    (Date.parse(`${legSpans[legSpans.length - 1]!.end}T00:00:00Z`) - Date.parse(`${legSpans[0]!.start}T00:00:00Z`)) /
    (365.25 * 24 * 3600 * 1000);
  return years > 0 ? Math.pow(cum, 1 / years) - 1 : null;
}

// ─── Formatting ──────────────────────────────────────────────────────────

function pp(x: number | null, digits = 2): string {
  if (x === null || !Number.isFinite(x)) return "—";
  return `${(x * 100).toFixed(digits)}`;
}

function pct(x: number | null, digits = 1): string {
  if (x === null || !Number.isFinite(x)) return "—";
  return `${(x * 100).toFixed(digits)}%`;
}

function ciStr(ci: Interval | null): string {
  return ci ? `[${pp(ci.lo)}, ${pp(ci.hi)}]` : "—";
}

// ─── Main ────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const iterIdx = argv.indexOf("--iterations");
  const iterations = iterIdx >= 0 ? parseInt(argv[iterIdx + 1] ?? "1000", 10) : 1000;
  const seedIdx = argv.indexOf("--seed");
  const seed = seedIdx >= 0 ? parseInt(argv[seedIdx + 1] ?? "1", 10) : 1;

  const panelPath = resolve(process.cwd(), PANEL_PATH);
  if (!existsSync(panelPath)) {
    console.error(`${panelPath} missing — build it first: npx tsx scripts/backtest-band.ts --pit --rebuild-panel`);
    process.exit(2);
  }
  const panel = JSON.parse(readFileSync(panelPath, "utf8")) as BandPanel;
  console.log(`panel: ${panel.dates.length} dates (${panel.dates[0]!.date} → ${panel.dates[panel.dates.length - 1]!.date}); ${panel.meta}`);

  if (argv.includes("--build-fv")) {
    await buildFvSidecar(panel);
    return;
  }

  const sidecarPath = resolve(process.cwd(), SIDECAR_PATH);
  if (!existsSync(sidecarPath)) {
    console.error(`${sidecarPath} missing — build it first: npx tsx --max-old-space-size=8192 scripts/backtest-full-engine.ts --build-fv`);
    process.exit(2);
  }
  const sidecar = JSON.parse(readFileSync(sidecarPath, "utf8")) as FvSidecar;
  if (sidecar.panelBuiltAt !== panel.builtAt) {
    console.warn(`WARNING: sidecar was built against panel builtAt=${sidecar.panelBuiltAt}, current panel builtAt=${panel.builtAt} — rebuild the sidecar.`);
  }

  console.log("building observations...");
  const { obs, missingCharts, globalMax, fvCoverage } = buildObservations(panel, sidecar);
  console.log(`observations: ${obs.length}; cache horizon ${globalMax}; fv known for ${(fvCoverage * 100).toFixed(1)}%; charts missing for ${missingCharts.length} symbols`);
  const regimeByDate = buildRegimeByDate(panel.dates.map((d) => d.date));
  const obsIndex = new Map<string, Obs>();
  for (const o of obs) obsIndex.set(`${o.date}|${o.sym}`, o);

  const out: string[] = [];
  out.push(`# Full-engine backtest — full tables`);
  out.push("");
  out.push(`Panel: ${panel.meta}; ${panel.dates.length} dates (${panel.dates[0]!.date} → ${panel.dates[panel.dates.length - 1]!.date}).`);
  out.push(`Sidecar: ${sidecar.meta}; built ${sidecar.builtAt}.`);
  out.push(`Observations: ${obs.length}. Cache price horizon: ${globalMax}. Iterations: ${iterations}, seed ${seed}.`);
  out.push(`Value dot known (non-null): ${(fvCoverage * 100).toFixed(1)}% of observations.`);
  out.push(`Charts missing: ${missingCharts.length === 0 ? "none" : missingCharts.join(" ")}.`);
  out.push("");

  const cutoff = shiftDays(globalMax, -7);
  const lastComplete12 = panel.dates.map((d) => d.date).filter((d) => shiftMonths(d, 12) <= cutoff).pop();
  const lastComplete36 = panel.dates.map((d) => d.date).filter((d) => shiftMonths(d, 36) <= cutoff).pop();
  out.push(`Last signal date with a complete 12m window: ${lastComplete12 ?? "—"}; 36m: ${lastComplete36 ?? "—"}.`);
  out.push("");

  // ── Current-day readout (descriptive) ──
  const lastDate = panel.dates[panel.dates.length - 1]!.date;
  const lastObs = obs.filter((o) => o.date === lastDate);
  const quad = (v: boolean | null, t: boolean | null): number =>
    lastObs.filter((o) => o.value === v && o.trend === t).length;
  out.push(`## Current-day readout (${lastDate}, eligible: ${lastObs.length})`);
  out.push("");
  out.push(`Both green: ${quad(true, true)} · value-green/trend-red: ${quad(true, false)} · value-red/trend-green: ${quad(false, true)} · both red: ${quad(false, false)} · any unknown: ${lastObs.filter((o) => o.value === null || o.trend === null).length}. Market light: ${regimeByDate.get(lastDate) === null ? "unknown" : regimeByDate.get(lastDate) ? "risk-on" : "risk-off"}.`);
  out.push("");

  type CellRecord = {
    comp: CompKey;
    pop: PopKey;
    stats: Map<string, CellStats>;
    trimmed: Map<string, { dTail12: number | null; dEx12: number | null; dTrough: number | null; dEx36: number | null }>;
    ciDate: Partial<Record<OutcomeKey, Interval | null>>;
    ciSym: Partial<Record<OutcomeKey, Interval | null>>;
    nulls: NullDists;
    nullPct: Partial<Record<OutcomeKey, number>>;
  };
  const cells: CellRecord[] = [];
  const fullWindow = WINDOWS[0]!;

  for (const pop of POPS) {
    for (const comp of COMPARISONS) {
      console.log(`cell ${comp.key} × ${pop}: stats, bootstraps, null (${iterations} iters)...`);
      const rows = comparisonRows(obs, comp, pop);
      const stats = new Map<string, CellStats>();
      for (const w of WINDOWS) stats.set(w.name, cellStats(rows, w));

      const trimmed = new Map<string, { dTail12: number | null; dEx12: number | null; dTrough: number | null; dEx36: number | null }>();
      for (const w of WINDOWS) {
        const t12 = cellStats(trimmedRows(rows, w, (r) => r.fwd12), w);
        const tTr = cellStats(trimmedRows(rows, w, (r) => r.trough12), w);
        const t36 = cellStats(trimmedRows(rows, w, (r) => r.fwd36), w);
        trimmed.set(w.name, { dTail12: t12.dTail12, dEx12: t12.dEx12, dTrough: tTr.dTrough, dEx36: t36.dEx36 });
      }

      const full = stats.get("full")!;
      const ciDate: CellRecord["ciDate"] = {};
      const rngSeed = seed + COMPS.indexOf(comp.key) * 10 + POPS.indexOf(pop);
      for (const o of OUTCOMES) {
        const arr = full.perDate[o];
        ciDate[o] = arr.length >= 5 ? bootstrapMeanCi(arr, 1000, 0.05, mulberry32(rngSeed * 7 + OUTCOMES.indexOf(o))) : null;
      }
      const ciSym = bootstrapBySymbolCis(rows, fullWindow, 1000, rngSeed * 13 + 3);

      const nulls = shuffledNull(rows, fullWindow, iterations, rngSeed * 31 + 1);
      const nullPct: CellRecord["nullPct"] = {};
      for (const o of OUTCOMES) {
        const real = statOf(full, o);
        if (real !== null && nulls[o].length > 0) nullPct[o] = percentileOf(nulls[o], real);
      }

      cells.push({ comp: comp.key, pop, stats, trimmed, ciDate, ciSym, nulls, nullPct });
    }
  }

  // ── E1 practical variant (null dots = not both-green; no verdict) ──
  const e1Practical: Comparison = { key: "E1", filter: () => true, signal: (o) => o.engine === true };
  const e1pRows = comparisonRows(obs, e1Practical, "eligible");
  const e1pFull = cellStats(e1pRows, fullWindow);

  // ── Results tables ──
  for (const pop of POPS) {
    out.push(`## Population: ${pop}`);
    out.push("");
    for (const w of WINDOWS) {
      out.push(`### ${pop} — ${w.name}`);
      out.push("");
      out.push(
        "| cell | coverage | n dates | tail12 pass | tail12 fail | Δtail12 (pp) | trough pass | trough fail | Δtrough (pp) | ex12 pass | ex12 fail | Δex12 (pp) | med ex12 p/f | ex36 pass | ex36 fail | Δex36 (pp) |",
      );
      out.push("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
      for (const comp of COMPS) {
        const c = cells.find((x) => x.comp === comp && x.pop === pop)!;
        const s = c.stats.get(w.name)!;
        out.push(
          `| ${comp} | ${pct(s.coverage)} | ${s.nDates12} | ${pct(s.tailPass)} | ${pct(s.tailFail)} | ${pp(s.dTail12)} | ` +
            `${pct(s.troughPass)} | ${pct(s.troughFail)} | ${pp(s.dTrough)} | ` +
            `${pp(s.ex12Pass)} | ${pp(s.ex12Fail)} | ${pp(s.dEx12)} | ${pp(s.medEx12Pass)}/${pp(s.medEx12Fail)} | ` +
            `${pp(s.ex36Pass)} | ${pp(s.ex36Fail)} | ${pp(s.dEx36)} |`,
        );
      }
      out.push("");
    }

    out.push(`### ${pop} — robustness (full window)`);
    out.push("");
    out.push(
      "| cell | Δtail12 | CI by date | CI by symbol | null p95 | real pctile | trimmed Δtail12 | Δex12 | CI by date | CI by symbol | trimmed Δex12 | Δtrough | trimmed | Δex36 | trimmed |",
    );
    out.push("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
    for (const comp of COMPS) {
      const c = cells.find((x) => x.comp === comp && x.pop === pop)!;
      const s = c.stats.get("full")!;
      const t = c.trimmed.get("full")!;
      const n95 = c.nulls.dTail12.length > 0 ? nullPercentile(c.nulls.dTail12, 0.95) : null;
      out.push(
        `| ${comp} | ${pp(s.dTail12)} | ${ciStr(c.ciDate.dTail12 ?? null)} | ${ciStr(c.ciSym.dTail12 ?? null)} | ${pp(n95)} | ` +
          `${c.nullPct.dTail12 !== undefined ? (c.nullPct.dTail12 * 100).toFixed(1) + "%" : "—"} | ${pp(t.dTail12)} | ` +
          `${pp(s.dEx12)} | ${ciStr(c.ciDate.dEx12 ?? null)} | ${ciStr(c.ciSym.dEx12 ?? null)} | ${pp(t.dEx12)} | ` +
          `${pp(s.dTrough)} | ${pp(t.dTrough)} | ${pp(s.dEx36)} | ${pp(t.dEx36)} |`,
      );
    }
    out.push("");

    out.push(`### ${pop} — regime sign check (Δtail12 per window)`);
    out.push("");
    out.push("| cell | pre-COVID | COVID | recent | same-sign regimes |");
    out.push("|---|---|---|---|---|");
    for (const comp of COMPS) {
      const c = cells.find((x) => x.comp === comp && x.pop === pop)!;
      const vals = REGIMES.map((r) => c.stats.get(r)!.dTail12);
      const fullSign = Math.sign(c.stats.get("full")!.dTail12 ?? 0);
      const agree = vals.filter((v) => v !== null && Math.sign(v) === fullSign && fullSign !== 0).length;
      out.push(`| ${comp} | ${pp(vals[0]!)} | ${pp(vals[1]!)} | ${pp(vals[2]!)} | ${agree}/3 |`);
    }
    out.push("");

    out.push(`### ${pop} — coverage flags (<15% or >85% mean pass rate in a window)`);
    out.push("");
    let anyFlag = false;
    for (const comp of COMPS) {
      const c = cells.find((x) => x.comp === comp && x.pop === pop)!;
      const flags: string[] = [];
      for (const w of WINDOWS) {
        const cov = c.stats.get(w.name)!.coverage;
        if (cov < 0.15 || cov > 0.85) flags.push(`${w.name} ${pct(cov)}`);
      }
      if (flags.length > 0) {
        out.push(`- ${comp}: ${flags.join(", ")}`);
        anyFlag = true;
      }
    }
    if (!anyFlag) out.push("- none");
    out.push("");
  }

  // ── E1 practical variant line ──
  out.push(`## E1 practical variant (unknown dots counted as not-both-green; eligible, full window; no verdict)`);
  out.push("");
  out.push(
    `coverage ${pct(e1pFull.coverage)}, Δtail12 ${pp(e1pFull.dTail12)} pp (vs ${pp(cells.find((c) => c.comp === "E1" && c.pop === "eligible")!.stats.get("full")!.dTail12)} pp null-excluded), Δex12 ${pp(e1pFull.dEx12)} pp, Δtrough ${pp(e1pFull.dTrough)} pp.`,
  );
  out.push("");

  // ── Regime overlay (context) ──
  out.push(`## Market light (context; date-level split, no verdict)`);
  out.push("");
  const riskOnDates = panel.dates.map((d) => d.date).filter((d) => regimeByDate.get(d) === true);
  const riskOffDates = panel.dates.map((d) => d.date).filter((d) => regimeByDate.get(d) === false);
  out.push(`Risk-on signal dates: ${riskOnDates.length}; risk-off: ${riskOffDates.length}; unknown: ${panel.dates.length - riskOnDates.length - riskOffDates.length}.`);
  out.push("");
  out.push("| window | cohort | regime | n dates | mean fwd12 | tail12 |");
  out.push("|---|---|---|---|---|---|");
  for (const w of WINDOWS) {
    for (const cohort of ["ENGINE-pass", "all eligible"] as const) {
      for (const on of [true, false]) {
        const dates: string[] = [];
        const means: number[] = [];
        const tails: number[] = [];
        for (const pd of panel.dates) {
          if (pd.date < w.start || pd.date > w.end) continue;
          if (regimeByDate.get(pd.date) !== on) continue;
          const dayObs = obs.filter(
            (o) => o.date === pd.date && (cohort === "all eligible" || o.engine === true) && o.fwd12 !== null,
          );
          if (dayObs.length < MIN_SIDE) continue;
          dates.push(pd.date);
          means.push(dayObs.reduce((a, o) => a + o.fwd12!, 0) / dayObs.length);
          tails.push(dayObs.filter((o) => o.fwd12! < TAIL_CUT).length / dayObs.length);
        }
        out.push(
          `| ${w.name} | ${cohort} | ${on ? "risk-on" : "risk-off"} | ${dates.length} | ${pp(meanOf(means))} | ${pct(meanOf(tails))} |`,
        );
      }
    }
  }
  out.push("");

  // ── Portfolio view (eligible; context) ──
  out.push(`## Portfolio view (eligible, EW panel legs; context, no verdicts)`);
  out.push("");
  out.push("| portfolio | window | legs | empty legs | avg names | ann. return | ann. vol | max DD | avg monthly turnover | SPY same legs |");
  out.push("|---|---|---|---|---|---|---|---|---|---|");
  const member = (date: string, sym: string): Obs | undefined => obsIndex.get(`${date}|${sym}`);
  const portfolios: Array<{ name: string; passFn?: (d: string, s: string) => boolean; cashWhen?: (d: string) => boolean }> = [
    { name: "ungated eligible" },
    { name: "VALUE green", passFn: (d, s) => member(d, s)?.value === true },
    { name: "TREND green", passFn: (d, s) => member(d, s)?.trend === true },
    { name: "ENGINE (both green)", passFn: (d, s) => member(d, s)?.engine === true },
    { name: "quad V+T−", passFn: (d, s) => member(d, s)?.value === true && member(d, s)?.trend === false },
    { name: "quad V−T+", passFn: (d, s) => member(d, s)?.value === false && member(d, s)?.trend === true },
    { name: "quad V−T−", passFn: (d, s) => member(d, s)?.value === false && member(d, s)?.trend === false },
    {
      name: "ENGINE + market light (cash 0% when off)",
      passFn: (d, s) => member(d, s)?.engine === true,
      cashWhen: (d) => regimeByDate.get(d) !== true,
    },
  ];
  for (const w of WINDOWS) {
    for (const p of portfolios) {
      const stats = portfolioView(panel, w, (d, s) => member(d, s) !== undefined, p.passFn, p.cashWhen);
      const spy = spyOverLegs(stats.legSpans);
      out.push(
        `| ${p.name} | ${w.name} | ${stats.nLegs} | ${stats.nEmptyLegs} | ${stats.avgCount.toFixed(0)} | ${pct(stats.annReturn, 2)} | ${pct(stats.annVol, 2)} | ${pct(stats.maxDrawdown, 1)} | ${pct(stats.avgMonthlyTurnover, 1)} | ${pct(spy, 2)} |`,
      );
    }
  }
  out.push("");

  // ── FDR across pre-registered cells ──
  out.push(`## False-discovery check (${COMPS.length} comparisons × ${POPS.length} populations × ${OUTCOMES.length} outcomes)`);
  out.push("");
  let tested = 0;
  let surviving = 0;
  const survivors: string[] = [];
  for (const pop of POPS) {
    for (const comp of COMPS) {
      const c = cells.find((x) => x.comp === comp && x.pop === pop)!;
      const s = c.stats.get("full")!;
      for (const o of OUTCOMES) {
        const real = statOf(s, o);
        const nullArr = c.nulls[o];
        if (real === null || nullArr.length === 0) continue;
        tested += 1;
        let survived: boolean;
        if (o === "dTail12" || o === "dTrough") {
          survived = real > nullPercentile(nullArr, 0.95);
        } else {
          const absNull = nullArr.map(Math.abs).sort((a, b) => a - b);
          survived = Math.abs(real) > nullPercentile(absNull, 0.95);
        }
        if (survived) {
          surviving += 1;
          survivors.push(`${comp}×${pop}×${o} (${pp(real)} pp)`);
        }
      }
    }
  }
  const expected = tested * 0.05;
  const ratio = expected > 0 ? surviving / expected : 0;
  const fdrVerdict = ratio > 5 ? "real-signal" : ratio > 2 ? "marginal" : "noise";
  out.push(`Cells tested: ${tested}. Surviving their null 95th percentile: ${surviving}. Expected by chance: ${expected.toFixed(1)}. Ratio ${ratio.toFixed(2)} → **${fdrVerdict}**.`);
  if (survivors.length > 0) out.push(`Survivors: ${survivors.join("; ")}.`);
  out.push("");

  // ── Pre-registered verdicts (eligible population, full window) ──
  out.push(`## Verdicts (pre-registered rule; eligible population, full window)`);
  out.push("");
  for (const comp of COMPS) {
    const c = cells.find((x) => x.comp === comp && x.pop === "eligible")!;
    const s = c.stats.get("full")!;
    const t = c.trimmed.get("full")!;
    const d = s.dTail12;
    const condA =
      d !== null && d >= 0.03 &&
      c.ciDate.dTail12 != null && c.ciDate.dTail12.lo > 0 &&
      c.ciSym.dTail12 != null && c.ciSym.dTail12.lo > 0;
    const regimeSigns = REGIMES.map((r) => c.stats.get(r)!.dTail12);
    const condB = d !== null && regimeSigns.filter((v) => v !== null && Math.sign(v) === Math.sign(d)).length >= 2;
    const condC = s.dEx12 !== null && s.dEx12 >= -0.01;
    const n95 = c.nulls.dTail12.length > 0 ? nullPercentile(c.nulls.dTail12, 0.95) : null;
    const condD = d !== null && n95 !== null && d > n95;
    const condE = t.dTail12 !== null && t.dTail12 >= 0.03 && t.dEx12 !== null && t.dEx12 >= -0.01;
    const supported = condA && condB && condC && condD && condE;
    out.push(
      `- **${comp} ${COMP_LABEL[comp]}: ${supported ? "SUPPORTED" : "not supported"}** — ` +
        `(a) Δtail12 ${pp(d)} pp ≥3 & CIs>0: ${condA ? "pass" : "FAIL"}; ` +
        `(b) regime signs: ${condB ? "pass" : "FAIL"}; ` +
        `(c) Δex12 ${pp(s.dEx12)} pp ≥ −1: ${condC ? "pass" : "FAIL"}; ` +
        `(d) beats null p95 (${pp(n95)}): ${condD ? "pass" : "FAIL"}; ` +
        `(e) trimmed (${pp(t.dTail12)} pp, Δex12 ${pp(t.dEx12)}): ${condE ? "pass" : "FAIL"}`,
    );
  }
  out.push("");

  const reportPath = resolve(process.cwd(), "tmp/full-engine-report.md");
  mkdirSync(resolve(process.cwd(), "tmp"), { recursive: true });
  writeFileSync(reportPath, out.join("\n"), "utf8");
  console.log(out.join("\n"));
  console.log(`report written to ${reportPath}`);
}

const isDirectRun =
  import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/")}` ||
  process.argv[1]?.endsWith("backtest-full-engine.ts");

if (isDirectRun) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
