#!/usr/bin/env tsx
/**
 * Trend-gate backtest (2026-12-16). One question: does a simple trend
 * condition, used as a pass/fail GATE on names the ranker already
 * likes, reduce the loss tail without giving up return? Research only
 * — no production ranking, weights, or web-app changes.
 *
 * ── PRE-REGISTRATION (fixed before any results were computed) ────────
 *
 * Panel: tmp/band-pit-panel.json exactly as built by
 * scripts/backtest-band.ts --pit (144 month-ends 2014-11-30 →
 * 2026-10-31, PIT membership, delisted recovered, production ranker,
 * DEFAULT_WEIGHTS). No second panel. Prices come from the same
 * tmp/backtest-cache daily charts the panel was built from (chart-only
 * cache merge to extend stale series forward; union-by-date, fresh
 * wins — mirrors backtest.ts mergeChart).
 *
 * Populations, evaluated at every PIT month-end:
 *   eligible — every panel row at the date (production eligibility).
 *   topq     — top max(1, round(0.20·n)) of eligible by composite,
 *              ties broken by symbol ascending (simulator convention).
 *
 * Gates (booleans from prices known at the signal date; pure functions
 * in packages/ranking/src/backtest/trend-gates.ts; `null` = undefined
 * → observation excluded from that gate's comparison, never a fail):
 *   G1m price ≥ 10-month SMA of month-end closes (current month
 *       included — Faber). PRIMARY form of G1.
 *   G1d price ≥ 200-day SMA of daily closes (variant, reported
 *       alongside; excluded from the FDR cell count).
 *   G2  trailing 6-month total return strictly > 0 (zero fails).
 *   G3  price ≥ 0.75 × trailing 12-month high of daily closes
 *       (exactly at 25% below passes).
 *   G0  control: 12-1 momentum strictly above the cross-sectional
 *       median of the population on the date (ties fail). Expected to
 *       add nothing; pipeline check.
 * Price basis: G1m/G1d/G3 on split-adjusted RAW closes (price basis);
 * G2/G0 on dividend-adjusted closes (total-return basis).
 *
 * Outcomes per (date, name), pass vs fail on the same date:
 *   fwd12 / fwd36 — total return (adjusted closes), entry = first bar
 *     at/after the signal date (≤14 calendar days after, else no
 *     entry; panel convention), exit = first bar at/after date+12m/36m.
 *     A series ending inside the window with the cache still extending
 *     ≥7 days past the target = delisting → marked at last print
 *     (panel convention). Window extending past the cache end =
 *     incomplete → outcome null (excluded), never guessed.
 *   excess12/36 — fwd minus the equal-weighted mean fwd of the SAME
 *     population on the date (over outcome-defined names, gate-blind).
 *   tail12 — fwd12 < −25%.
 *   trough12 — min RAW daily close over (date, date+12m] more than 35%
 *     below the signal-date raw close; null when the window is
 *     incomplete (delisted series: min over the remaining prints).
 *   Target-touch (PIT p25) — OMITTED: the panel carries no
 *     point-in-time fair values (stated deviation).
 *   Portfolio view — EW monthly-rebalanced portfolio of passing names
 *     vs the ungated population, compounded on the PANEL's own
 *     1-month legs (ann. return, monthly-vol ×√12, max drawdown,
 *     avg monthly one-way turnover). Inherits the panel's return
 *     path, including its NaN legs after 2026-04 (stated deviation).
 *     AMENDMENT (2026-12-16, after the first run): a leg is skipped
 *     when fewer than 10 population rows carry a finite panel return —
 *     the panel's post-2026-04 dates hold only 1–2 finite-return
 *     stragglers, and those 1-name legs polluted portfolio compounding
 *     (e.g. a +40% single-name July-2026 leg). Verdicts never read the
 *     portfolio view, so this cannot change any verdict.
 *   Coverage — pass share per date; flag windows where a gate's mean
 *     pass rate is <15% or >85%.
 *
 * Headline statistic per (gate, population, window, outcome):
 * per-date-averaged difference, fail-minus-pass for tail/trough
 * (positive = gate reduces the tail), pass-minus-fail for mean excess.
 * A date qualifies for an outcome when BOTH sides have ≥5
 * outcome-defined names. Medians are pooled over qualifying dates.
 *
 * Regimes: full 2015-01-01→, pre-COVID 2015-01-01→2018-12-31, COVID
 * 2019-01-01→2022-12-31, recent 2023-01-01→ (top-N report windows).
 *
 * Robustness (every headline number):
 *   - trimmed: per group, drop obs outside the [1%, 99%] quantiles of
 *     the outcome variable (fwd12 for tail12/excess12, trough12 for
 *     trough, fwd36 for excess36), recompute. Population means for
 *     excess stay untrimmed.
 *   - bootstrap CI ×2: by date (bootstrapMeanCi over the per-date Δs)
 *     and by symbol (cluster resample of symbols, recompute the
 *     per-date-averaged Δ; 1000 resamples, percentile CI). Seeded
 *     mulberry32 throughout.
 *   - shuffled null: permute the pass flag within each date (exact
 *     per-date pass rate preserved) via runShuffleNull, 1000
 *     iterations; report where the real Δ falls in the null.
 *   - FDR: 4 gates (G1m, G2, G3, G0) × 2 populations × 4 outcomes
 *     (Δtail12, Δtrough, Δexcess12, Δexcess36) = 32 cells; survivor =
 *     tail/trough Δ above the null 95th percentile (one-sided), or
 *     |Δexcess| above the 95th percentile of |null| (two-sided).
 *     Expected by chance 32×0.05 = 1.6; verdict ratio >5 real-signal,
 *     >2 marginal, else noise (mirrors ic/calibration.ts
 *     falseDiscoveryCheck).
 *
 * Verdict rule — a gate is SUPPORTED only if ALL hold for the
 * eligible population over the full window:
 *   (a) Δtail12 ≥ +3.0 pp and both bootstrap CIs exclude zero,
 *   (b) Δtail12 has the same sign in ≥2 of the 3 regime windows,
 *   (c) per-date-averaged mean excess12 of passing names ≥ failing
 *       names − 1.0 pp,
 *   (d) Δtail12 exceeds the 95th percentile of its shuffled null,
 *   (e) the trimmed Δtail12 is still ≥ +3.0 pp and trimmed (c) holds.
 * Anything else is NOT SUPPORTED. This block is frozen; results do
 * not edit it.
 *
 * ── Usage ────────────────────────────────────────────────────────────
 *   npx tsx scripts/backtest-trend-gate.ts --refresh-charts   # cache merge only
 *   npm run backtest-trend-gate -- [--iterations 1000] [--seed 1]
 * Full tables → tmp/trend-gate-report.md; findings doc is curated
 * separately under docs/.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import YahooFinance from "yahoo-finance2";
import {
  bootstrapMeanCi,
  mulberry32,
  quantileSorted,
  type Interval,
} from "../packages/ranking/src/stats.js";
import { runShuffleNull, nullPercentile } from "../packages/ranking/src/backtest/shuffle-null.js";
import {
  gateNearHigh,
  gateRecentReturn,
  gateTrendDailySma,
  gateTrendMonthlySma,
  lastCloseAtOrBefore,
  momentum12m1,
  shiftMonths,
  type TrendBar,
} from "../packages/ranking/src/backtest/trend-gates.js";
import { retryYahoo } from "../packages/data/src/yahoo/retry.js";

const yf = new YahooFinance({ suppressNotices: ["yahooSurvey"] });

// ─── Panel shapes (mirrors backtest-band.ts) ─────────────────────────────

type PanelRow = { s: string; c: number; mc: number; r: number };
type BandPanelDate = { date: string; rows: PanelRow[] };
type BandPanel = { mode: string; builtAt: string; meta: string; dates: BandPanelDate[] };

type WindowSpec = { name: string; start: string; end: string };
const WINDOWS: WindowSpec[] = [
  { name: "full", start: "2015-01-01", end: "2099-01-01" },
  { name: "pre-COVID", start: "2015-01-01", end: "2018-12-31" },
  { name: "COVID", start: "2019-01-01", end: "2022-12-31" },
  { name: "recent", start: "2023-01-01", end: "2099-01-01" },
];
const REGIMES = ["pre-COVID", "COVID", "recent"];

const MIN_SIDE = 5; // per-date minimum obs on each side of the gate
const TAIL_CUT = -0.25;
const TROUGH_CUT = -0.35;
const CACHE_DIR = "tmp/backtest-cache";

type GateKey = "G1m" | "G1d" | "G2" | "G3" | "G0";
const GATES: GateKey[] = ["G1m", "G1d", "G2", "G3", "G0"];
const FDR_GATES: GateKey[] = ["G1m", "G2", "G3", "G0"]; // G1d is a variant
type PopKey = "eligible" | "topq";
const POPS: PopKey[] = ["eligible", "topq"];
type OutcomeKey = "dTail12" | "dTrough" | "dEx12" | "dEx36";
const OUTCOMES: OutcomeKey[] = ["dTail12", "dTrough", "dEx12", "dEx36"];

// ─── Chart cache access ──────────────────────────────────────────────────

type Bar = { date: string; adj: number; raw: number };
type RawQuote = { date: Date | string; close: number | null; adjclose?: number | null };
type RawChart = { quotes?: RawQuote[]; events?: unknown; meta?: unknown };

function isoOf(d: Date | string): string {
  return d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10);
}

/** Lean chart reader — same price mapping as backtest.ts pullHistory
 * (adjclose = total-return basis, close = split-adjusted raw). */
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
  // Dedupe by date, later entry wins (mergeChart invariant).
  const dedup: Bar[] = [];
  for (const b of out) {
    if (dedup.length > 0 && dedup[dedup.length - 1]!.date === b.date) dedup[dedup.length - 1] = b;
    else dedup.push(b);
  }
  return dedup;
}

/** First index with bars[i].date >= iso (bars.length when none). */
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

// ─── Chart refresh (--refresh-charts): cache merge, chart endpoint only ──

async function refreshCharts(symbols: string[]): Promise<void> {
  const todayIso = new Date().toISOString().slice(0, 10);
  const staleBefore = shiftDays(todayIso, -7);
  const today = new Date();
  const period1 = new Date(today.getFullYear() - 15, 0, 1);
  let refreshed = 0;
  let skippedFresh = 0;
  let skippedEnded = 0;
  let failed = 0;
  for (const sym of symbols) {
    const path = resolve(CACHE_DIR, sym, "chart.json");
    let old: RawChart | null = null;
    if (existsSync(path)) old = JSON.parse(readFileSync(path, "utf8")) as RawChart;
    const lastIso = old?.quotes?.length ? isoOf(old.quotes[old.quotes.length - 1]!.date) : null;
    if (lastIso && lastIso >= staleBefore) {
      skippedFresh += 1;
      continue;
    }
    if (lastIso && lastIso < "2026-01-01") {
      // Series ended before the global stale date — delisted; complete.
      skippedEnded += 1;
      continue;
    }
    try {
      const fresh = (await retryYahoo(
        () => yf.chart(sym.replace(/\./g, "-"), { period1, period2: today, interval: "1d" }),
        { maxAttempts: 3 },
      )) as unknown as RawChart;
      // Union by date, fresh wins (mergeChart semantics); drop any
      // today-dated quote — it may be an in-progress session bar.
      const map = new Map<string, RawQuote>();
      for (const q of old?.quotes ?? []) map.set(isoOf(q.date), q);
      for (const q of fresh.quotes ?? []) map.set(isoOf(q.date), q);
      map.delete(todayIso);
      const merged = [...map.values()].sort((a, b) => isoOf(a.date).localeCompare(isoOf(b.date)));
      writeFileSync(path, JSON.stringify({ ...(old ?? {}), ...fresh, quotes: merged }), "utf8");
      refreshed += 1;
      if (refreshed % 50 === 0) console.log(`  refreshed ${refreshed}...`);
      await new Promise((r) => setTimeout(r, 150));
    } catch (err) {
      failed += 1;
      console.warn(`  ${sym}: chart refresh failed — ${err instanceof Error ? err.message.slice(0, 80) : err}`);
    }
  }
  console.log(
    `charts: ${refreshed} refreshed, ${skippedFresh} already fresh, ${skippedEnded} ended pre-2026 (complete), ${failed} failed`,
  );
}

// ─── Observations ────────────────────────────────────────────────────────

type Obs = {
  date: string;
  sym: string;
  topq: boolean;
  gates: Record<Exclude<GateKey, "G0">, boolean | null>;
  mom: number | null;
  g0: Partial<Record<PopKey, boolean | null>>; // resolved after median split
  fwd12: number | null;
  fwd36: number | null;
  trough12: number | null;
};

function buildObservations(panel: BandPanel): { obs: Obs[]; missingCharts: string[]; globalMax: string } {
  const symbols = new Set<string>();
  for (const d of panel.dates) for (const r of d.rows) symbols.add(r.s);

  // Per-date population membership.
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

  // Global cache horizon — anything needing prices past this is an
  // incomplete window, not a delisting.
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

  const obs: Obs[] = [];
  for (const [sym, dates] of datesBySymbol) {
    const bars = barsBySymbol.get(sym);
    if (!bars) continue;
    const lastBar = bars[bars.length - 1]!;
    for (const d of dates) {
      // Gate window: trailing 450 calendar days (covers 10 month-ends,
      // 200 trading days, 12-month lookbacks + anchor slack).
      const lo = lowerBound(bars, shiftDays(d, -450));
      const hi = lowerBound(bars, shiftDays(d, 1));
      const win = bars.slice(lo, hi);
      const rawWin: TrendBar[] = win.map((b) => ({ date: b.date, close: b.raw }));
      const adjWin: TrendBar[] = win.map((b) => ({ date: b.date, close: b.adj }));

      // Forward outcomes (adjusted for returns, raw for the trough).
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
        if (target > incompleteCutoff) return null; // window incomplete
        // Series ends ≥7d before the cache horizon → delisted: mark at
        // the last print (panel convention).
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

      obs.push({
        date: d,
        sym,
        topq: topqByDate.get(d)!.has(sym),
        gates: {
          G1m: gateTrendMonthlySma(rawWin, d),
          G1d: gateTrendDailySma(rawWin, d),
          G2: gateRecentReturn(adjWin, d),
          G3: gateNearHigh(rawWin, d),
        },
        mom: momentum12m1(adjWin, d),
        g0: {},
        fwd12,
        fwd36,
        trough12,
      });
    }
  }

  // G0: strictly above the cross-sectional median momentum of the
  // population on the date (ties fail; undefined momentum → null).
  for (const pop of POPS) {
    const byDate = new Map<string, Obs[]>();
    for (const o of obs) {
      if (pop === "topq" && !o.topq) continue;
      let arr = byDate.get(o.date);
      if (!arr) {
        arr = [];
        byDate.set(o.date, arr);
      }
      arr.push(o);
    }
    for (const [, rows] of byDate) {
      const moms = rows.map((o) => o.mom).filter((m): m is number => m !== null).sort((a, b) => a - b);
      const median = moms.length > 0 ? quantileSorted(moms, 0.5) : null;
      for (const o of rows) {
        o.g0[pop] = o.mom === null || median === null ? null : o.mom > median;
      }
    }
  }

  return { obs, missingCharts, globalMax };
}

function passOf(o: Obs, gate: GateKey, pop: PopKey): boolean | null {
  return gate === "G0" ? (o.g0[pop] ?? null) : o.gates[gate];
}

/** date|sym → obs, for the portfolio view's membership test. */
const obsIndex = new Map<string, Obs>();

function inPop(o: Obs, pop: PopKey): boolean {
  return pop === "eligible" || o.topq;
}

// ─── Population means (gate-blind) for excess returns ────────────────────

type PopMeans = Map<string, { m12: number | null; m36: number | null }>;

function popMeans(obs: Obs[]): PopMeans {
  const acc = new Map<string, { s12: number; n12: number; s36: number; n36: number }>();
  for (const o of obs) {
    for (const pop of POPS) {
      if (!inPop(o, pop)) continue;
      const key = `${o.date}|${pop}`;
      let a = acc.get(key);
      if (!a) {
        a = { s12: 0, n12: 0, s36: 0, n36: 0 };
        acc.set(key, a);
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
  }
  const out: PopMeans = new Map();
  for (const [key, a] of acc) {
    out.set(key, {
      m12: a.n12 > 0 ? a.s12 / a.n12 : null,
      m36: a.n36 > 0 ? a.s36 / a.n36 : null,
    });
  }
  return out;
}

// ─── Cell statistics ─────────────────────────────────────────────────────

type SideRow = { date: string; sym: string; pass: boolean; fwd12: number | null; fwd36: number | null; trough12: number | null; ex12: number | null; ex36: number | null };

/** Rows of a (gate, population) comparison: gate defined, population
 * membership applied, excess attached. */
function comparisonRows(obs: Obs[], gate: GateKey, pop: PopKey, means: PopMeans): SideRow[] {
  const rows: SideRow[] = [];
  for (const o of obs) {
    if (!inPop(o, pop)) continue;
    const pass = passOf(o, gate, pop);
    if (pass === null) continue;
    const m = means.get(`${o.date}|${pop}`);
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
  coverage: number; // avg per-date pass share (gate-defined obs)
  nDates12: number;
  tailPass: number | null; // per-date-avg level
  tailFail: number | null;
  dTail12: number | null; // fail − pass
  nDatesTr: number;
  troughPass: number | null;
  troughFail: number | null;
  dTrough: number | null;
  nDatesEx12: number;
  ex12Pass: number | null; // per-date-avg mean excess
  ex12Fail: number | null;
  dEx12: number | null; // pass − fail
  medEx12Pass: number | null; // pooled medians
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
    // Single pass per date — this function sits inside the 1000-
    // iteration null and bootstrap loops.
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

/** Trim per group on the outcome variable's own [1%,99%] pooled
 * quantiles inside the window, then recompute (population means for
 * excess stay untrimmed — they are attached upstream). */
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

// ─── Bootstrap by symbol (cluster resample; composition of existing
//     primitives: mulberry32 RNG + percentile convention) ────────────────

function statOf(s: CellStats, outcome: OutcomeKey): number | null {
  return outcome === "dTail12" ? s.dTail12 : outcome === "dTrough" ? s.dTrough : outcome === "dEx12" ? s.dEx12 : s.dEx36;
}

/** One resample loop collects all four outcome statistics. */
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

// ─── Shuffled null (runShuffleNull; permute the pass flag per date) ──────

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

// ─── Portfolio view (panel legs) ─────────────────────────────────────────

type PortfolioStats = {
  nLegs: number;
  annReturn: number | null;
  annVol: number | null;
  maxDrawdown: number | null;
  avgMonthlyTurnover: number | null;
  avgCount: number;
};

function portfolioView(
  panel: BandPanel,
  window: WindowSpec,
  inPopFn: (date: string, sym: string) => boolean,
  passFn?: (date: string, sym: string) => boolean,
): PortfolioStats {
  const legs: number[] = [];
  let firstDate: string | null = null;
  let lastDate: string | null = null;
  let prevSet: Set<string> | null = null;
  const turnovers: number[] = [];
  const counts: number[] = [];
  for (let i = 0; i < panel.dates.length - 1; i += 1) {
    const d = panel.dates[i]!;
    if (d.date < window.start || d.date > window.end) continue;
    const popRows = d.rows.filter((r) => inPopFn(d.date, r.s) && Number.isFinite(r.r));
    // Leg-breadth floor (see pre-registration amendment): skip dates
    // where the panel's finite-return breadth has collapsed.
    if (popRows.length < 10) continue;
    const members = passFn ? popRows.filter((r) => passFn(d.date, r.s)) : popRows;
    const set = new Set(members.map((r) => r.s));
    counts.push(set.size);
    if (prevSet) {
      const adds = [...set].filter((s) => !prevSet!.has(s)).length;
      const drops = [...prevSet].filter((s) => !set.has(s)).length;
      const avgSize = (set.size + prevSet.size) / 2;
      if (avgSize > 0) turnovers.push((adds + drops) / 2 / avgSize);
    }
    prevSet = set;
    if (members.length === 0) continue;
    if (firstDate === null) firstDate = d.date;
    lastDate = panel.dates[i + 1]!.date;
    legs.push(members.reduce((a, r) => a + r.r, 0) / members.length);
  }
  if (legs.length === 0 || !firstDate || !lastDate) {
    return { nLegs: 0, annReturn: null, annVol: null, maxDrawdown: null, avgMonthlyTurnover: null, avgCount: 0 };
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
    annReturn: years > 0 ? Math.pow(cum, 1 / years) - 1 : null,
    annVol: Math.sqrt(varLeg) * Math.sqrt(12),
    maxDrawdown: maxDd,
    avgMonthlyTurnover: meanOf(turnovers),
    avgCount: counts.length > 0 ? counts.reduce((a, b) => a + b, 0) / counts.length : 0,
  };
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

  const panelPath = resolve(process.cwd(), "tmp/band-pit-panel.json");
  if (!existsSync(panelPath)) {
    console.error(`${panelPath} missing — build it first: npx tsx scripts/backtest-band.ts --pit --rebuild-panel`);
    process.exit(2);
  }
  const panel = JSON.parse(readFileSync(panelPath, "utf8")) as BandPanel;
  console.log(`panel: ${panel.dates.length} dates (${panel.dates[0]!.date} → ${panel.dates[panel.dates.length - 1]!.date}); ${panel.meta}`);

  if (argv.includes("--refresh-charts")) {
    const symbols = new Set<string>();
    for (const d of panel.dates) for (const r of d.rows) symbols.add(r.s);
    console.log(`refresh-charts: ${symbols.size} panel symbols (cache merge, chart endpoint only)`);
    await refreshCharts([...symbols].sort());
    return;
  }

  console.log("building observations...");
  const { obs, missingCharts, globalMax } = buildObservations(panel);
  console.log(`observations: ${obs.length}; cache horizon ${globalMax}; charts missing for ${missingCharts.length} symbols${missingCharts.length > 0 ? ` (${missingCharts.slice(0, 10).join(" ")}${missingCharts.length > 10 ? " …" : ""})` : ""}`);
  const means = popMeans(obs);
  for (const o of obs) obsIndex.set(`${o.date}|${o.sym}`, o);

  const out: string[] = [];
  out.push(`# Trend-gate backtest — full tables`);
  out.push("");
  out.push(`Panel: ${panel.meta}; ${panel.dates.length} dates (${panel.dates[0]!.date} → ${panel.dates[panel.dates.length - 1]!.date}).`);
  out.push(`Observations: ${obs.length}. Cache price horizon: ${globalMax}. Iterations: ${iterations}, seed ${seed}.`);
  out.push(`Charts missing: ${missingCharts.length === 0 ? "none" : missingCharts.join(" ")}.`);
  out.push("");

  // Latest signal date with a complete 12m window (diagnostic).
  const cutoff = shiftDays(globalMax, -7);
  const lastComplete12 = panel.dates.map((d) => d.date).filter((d) => shiftMonths(d, 12) <= cutoff).pop();
  const lastComplete36 = panel.dates.map((d) => d.date).filter((d) => shiftMonths(d, 36) <= cutoff).pop();
  out.push(`Last signal date with a complete 12m window: ${lastComplete12 ?? "—"}; 36m: ${lastComplete36 ?? "—"}.`);
  out.push("");

  type CellRecord = {
    gate: GateKey;
    pop: PopKey;
    stats: Map<string, CellStats>; // by window
    trimmed: Map<string, { dTail12: number | null; dEx12: number | null; dTrough: number | null; dEx36: number | null }>;
    ciDate: Partial<Record<OutcomeKey, Interval | null>>;
    ciSym: Partial<Record<OutcomeKey, Interval | null>>;
    nulls: NullDists;
    nullPct: Partial<Record<OutcomeKey, number>>;
  };
  const cells: CellRecord[] = [];
  const fullWindow = WINDOWS[0]!;

  for (const pop of POPS) {
    for (const gate of GATES) {
      console.log(`cell ${gate} × ${pop}: stats, bootstraps, null (${iterations} iters)...`);
      const rows = comparisonRows(obs, gate, pop, means);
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
      const rngSeed = seed + GATES.indexOf(gate) * 10 + POPS.indexOf(pop);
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

      cells.push({ gate, pop, stats, trimmed, ciDate, ciSym, nulls, nullPct });
    }
  }

  // ── Results tables ──
  for (const pop of POPS) {
    out.push(`## Population: ${pop}`);
    out.push("");
    for (const w of WINDOWS) {
      out.push(`### ${pop} — ${w.name}`);
      out.push("");
      out.push(
        "| gate | coverage | n dates | tail12 pass | tail12 fail | Δtail12 (pp) | trough pass | trough fail | Δtrough (pp) | ex12 pass | ex12 fail | Δex12 (pp) | med ex12 p/f | ex36 pass | ex36 fail | Δex36 (pp) |",
      );
      out.push("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
      for (const gate of GATES) {
        const c = cells.find((x) => x.gate === gate && x.pop === pop)!;
        const s = c.stats.get(w.name)!;
        out.push(
          `| ${gate} | ${pct(s.coverage)} | ${s.nDates12} | ${pct(s.tailPass)} | ${pct(s.tailFail)} | ${pp(s.dTail12)} | ` +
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
      "| gate | Δtail12 | CI by date | CI by symbol | null p95 | real pctile | trimmed Δtail12 | Δex12 | CI by date | CI by symbol | trimmed Δex12 | Δtrough | trimmed | Δex36 | trimmed |",
    );
    out.push("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
    for (const gate of GATES) {
      const c = cells.find((x) => x.gate === gate && x.pop === pop)!;
      const s = c.stats.get("full")!;
      const t = c.trimmed.get("full")!;
      const n95 = c.nulls.dTail12.length > 0 ? nullPercentile(c.nulls.dTail12, 0.95) : null;
      out.push(
        `| ${gate} | ${pp(s.dTail12)} | ${ciStr(c.ciDate.dTail12 ?? null)} | ${ciStr(c.ciSym.dTail12 ?? null)} | ${pp(n95)} | ` +
          `${c.nullPct.dTail12 !== undefined ? (c.nullPct.dTail12 * 100).toFixed(1) + "%" : "—"} | ${pp(t.dTail12)} | ` +
          `${pp(s.dEx12)} | ${ciStr(c.ciDate.dEx12 ?? null)} | ${ciStr(c.ciSym.dEx12 ?? null)} | ${pp(t.dEx12)} | ` +
          `${pp(s.dTrough)} | ${pp(t.dTrough)} | ${pp(s.dEx36)} | ${pp(t.dEx36)} |`,
      );
    }
    out.push("");

    out.push(`### ${pop} — regime sign check (Δtail12 per window)`);
    out.push("");
    out.push("| gate | pre-COVID | COVID | recent | same-sign regimes |");
    out.push("|---|---|---|---|---|");
    for (const gate of GATES) {
      const c = cells.find((x) => x.gate === gate && x.pop === pop)!;
      const vals = REGIMES.map((r) => c.stats.get(r)!.dTail12);
      const fullSign = Math.sign(c.stats.get("full")!.dTail12 ?? 0);
      const agree = vals.filter((v) => v !== null && Math.sign(v) === fullSign && fullSign !== 0).length;
      out.push(`| ${gate} | ${pp(vals[0]!)} | ${pp(vals[1]!)} | ${pp(vals[2]!)} | ${agree}/3 |`);
    }
    out.push("");

    out.push(`### ${pop} — portfolio view (panel legs; return path ends at the panel's last finite leg)`);
    out.push("");
    out.push("| portfolio | window | legs | avg names | ann. return | ann. vol | max DD | avg monthly turnover |");
    out.push("|---|---|---|---|---|---|---|---|");
    const popMember = (date: string, sym: string, gate?: GateKey): boolean => {
      const o = obsIndex.get(`${date}|${sym}`);
      if (!o || !inPop(o, pop)) return false;
      if (!gate) return true;
      return passOf(o, gate, pop) === true;
    };
    for (const w of WINDOWS) {
      const base = portfolioView(panel, w, (d, s) => popMember(d, s));
      out.push(
        `| ungated ${pop} | ${w.name} | ${base.nLegs} | ${base.avgCount.toFixed(0)} | ${pct(base.annReturn, 2)} | ${pct(base.annVol, 2)} | ${pct(base.maxDrawdown, 1)} | ${pct(base.avgMonthlyTurnover, 1)} |`,
      );
      for (const gate of GATES) {
        const p = portfolioView(panel, w, (d, s) => popMember(d, s), (d, s) => popMember(d, s, gate));
        out.push(
          `| ${gate} pass | ${w.name} | ${p.nLegs} | ${p.avgCount.toFixed(0)} | ${pct(p.annReturn, 2)} | ${pct(p.annVol, 2)} | ${pct(p.maxDrawdown, 1)} | ${pct(p.avgMonthlyTurnover, 1)} |`,
        );
      }
    }
    out.push("");

    out.push(`### ${pop} — coverage flags (<15% or >85% mean pass rate in a window)`);
    out.push("");
    for (const gate of GATES) {
      const c = cells.find((x) => x.gate === gate && x.pop === pop)!;
      const flags: string[] = [];
      for (const w of WINDOWS) {
        const cov = c.stats.get(w.name)!.coverage;
        if (cov < 0.15 || cov > 0.85) flags.push(`${w.name} ${pct(cov)}`);
      }
      if (flags.length > 0) out.push(`- ${gate}: ${flags.join(", ")}`);
    }
    out.push("");
  }

  // ── FDR across pre-registered cells ──
  out.push(`## False-discovery check (${FDR_GATES.length} gates × ${POPS.length} populations × ${OUTCOMES.length} outcomes)`);
  out.push("");
  let tested = 0;
  let surviving = 0;
  const survivors: string[] = [];
  for (const pop of POPS) {
    for (const gate of FDR_GATES) {
      const c = cells.find((x) => x.gate === gate && x.pop === pop)!;
      const s = c.stats.get("full")!;
      for (const o of OUTCOMES) {
        const real = s[o === "dTail12" ? "dTail12" : o === "dTrough" ? "dTrough" : o === "dEx12" ? "dEx12" : "dEx36"];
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
          survivors.push(`${gate}×${pop}×${o} (${pp(real)} pp)`);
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
  for (const gate of GATES) {
    const c = cells.find((x) => x.gate === gate && x.pop === "eligible")!;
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
      `- **${gate}: ${supported ? "SUPPORTED" : "not supported"}** — ` +
        `(a) Δtail12 ${pp(d)} pp ≥3 & CIs>0: ${condA ? "pass" : "FAIL"}; ` +
        `(b) regime signs: ${condB ? "pass" : "FAIL"}; ` +
        `(c) Δex12 ${pp(s.dEx12)} pp ≥ −1: ${condC ? "pass" : "FAIL"}; ` +
        `(d) beats null p95 (${pp(n95)}): ${condD ? "pass" : "FAIL"}; ` +
        `(e) trimmed (${pp(t.dTail12)} pp, Δex12 ${pp(t.dEx12)}): ${condE ? "pass" : "FAIL"}`,
    );
  }
  out.push("");

  const reportPath = resolve(process.cwd(), "tmp/trend-gate-report.md");
  mkdirSync(resolve(process.cwd(), "tmp"), { recursive: true });
  writeFileSync(reportPath, out.join("\n"), "utf8");
  console.log(out.join("\n"));
  console.log(`report written to ${reportPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
