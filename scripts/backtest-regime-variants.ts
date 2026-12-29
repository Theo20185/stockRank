#!/usr/bin/env tsx
/**
 * Market-regime variant backtest (2026-12-29). One question: for the
 * SPXL/BIL sleeve driven by the shipped 200-day-MA rule, does a
 * STRICTER ENTRY (band / confirmation / month-end / slope) improve on
 * the plain cross? Research only — the shipped rule, page, and artifact
 * are untouched by this script.
 *
 * ── PRE-REGISTRATION (fixed before any results were computed) ────────
 *
 * Data (Yahoo daily bars, cached tmp/regime-variants-cache/, partial
 * current-day bar dropped by NY date):
 *   ^GSPC    closes from 1986-01-01 — signal series (price index, the
 *            shipped rule's basis) with 200-bar SMA warmup.
 *   ^SP500TR closes from 1988-01-04 — P&L series (total return).
 *   ^IRX     13-week T-bill discount rate (%), forward-filled onto
 *            trading days — financing + off-leg yield.
 *   SPXL     adjusted closes from inception (2008-11) — instrument
 *            model validation only, never a backtest input.
 *
 * Bars: master = dates where both ^GSPC close and ^SP500TR return
 * exist and the 200d MA is warmed (≈ Oct 1988 →). Signals computed on
 * the full series; windows slice the master afterward, inheriting
 * cross-window state (realistic — a window does not reset positions).
 *
 * Instrument model (daily reset), validated before any variant runs:
 *   in  : 3·trDaily − 2·(rf + spread)/252 − ER/252,  ER = 0.0091
 *   out : rf/252 − offER/252,                        offER = 0.0014
 *   1×BH: 1·trDaily − ER/252,                        ER = 0.0009
 *   switch cost 5 bps of wealth per position change; taxes out of
 *   scope (IRA framing). Borrow spread calibrated ONCE on SPXL:
 *   s ∈ {0, 25, 50, 75, 100 bps} minimizing |annualized synthetic −
 *   annualized SPXL| over all common bars; REQUIRE daily-return corr
 *   ≥ 0.99 and post-calibration |gap| ≤ 1 pp/yr, else ABORT and
 *   report (no variant results from an unvalidated model).
 *
 * Execution: position during bar t = signal after close t−1 (lag 1,
 * trade at the signal close — the optimistic end of "act next
 * trading day"). Lag 2 (trade at the following close — pessimistic
 * end) is the robustness run; the user's real fill sits between.
 *
 * Variants (state machines in scripts/regime-variants.ts, all on the
 * same 200d MA of ^GSPC closes; always-strict exits unless noted):
 *   V0   plain cross — shipped rule (in iff close > MA).
 *   E05/E10/E20  entry band +0.5%/+1%/+2%, exit at the plain cross.
 *   S05/S10      symmetric band ±0.5%/±1% (lazy exit too).
 *   C2/C5        2/5 consecutive closes above to enter; exit at once.
 *   ME           plain cross evaluated only at month-ends (Faber).
 *   SL           entry requires MA > MA 20 bars ago; exit at cross.
 * Benchmarks (context only, never pass/fail): 3×BH, 1×BH, BIL.
 *
 * Decision windows: FULL (≈1988-10 → last completed close), H1
 * 1989-01-01→2007-12-31, H2 2008-01-01→end. 2015→end reported as
 * context only.
 *
 * PASS rule (a variant "beats the shipped rule") — in FULL and H1 and
 * H2, all three, vs V0's same-window numbers:
 *   flips/yr ≤ 0.75 × V0   (the structural claim: fewer whipsaws)
 *   CAGR ≥ V0 − 0.25 pp    (return give-up within noise)
 *   maxDD ≤ V0 + 1 pp      (no new drawdown risk)
 * Passers must also satisfy all three criteria at lag 2 (vs V0 at
 * lag 2) to be called ROBUST. Among robust passers prefer fewest
 * parameters, then lowest FULL maxDD. Return DIFFERENCES between
 * variants are read as noise unless they exceed ±1 pp/yr with a
 * consistent sign across H1 and H2 (single-series timing backtest —
 * no cross-sectional null is available; the literature prior is that
 * variant return deltas are noise).
 * ─────────────────────────────────────────────────────────────────────
 *
 * Usage: npx tsx scripts/backtest-regime-variants.ts [--refresh]
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import YahooFinance from "yahoo-finance2";
import { retryYahoo } from "../packages/data/src/yahoo/retry.js";
import {
  applyLag,
  cagrFromWealth,
  maxDrawdown,
  signalSeries,
  simulateSleeve,
  smaSeries,
  switchStats,
  type Variant,
} from "./regime-variants.js";

// Run from the repo root (like every scripts/backtest-*.ts).
const CACHE_DIR = resolve(process.cwd(), "tmp/regime-variants-cache");
const REFRESH = process.argv.includes("--refresh");

const MA_WINDOW = 200;
const LEV_ER = 0.0091;
const OFF_ER = 0.0014;
const ONEX_ER = 0.0009;
const SWITCH_COST = 0.0005;
const SPREAD_GRID = [0, 0.0025, 0.005, 0.0075, 0.01];

type Row = { date: string; close: number; adjclose: number };

/** NY calendar date (EST approximation — fine for dropping today's bar). */
function nyToday(): string {
  return new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
}

async function fetchDaily(symbol: string, period1: string): Promise<Row[]> {
  const safe = symbol.replace(/[^A-Za-z0-9]/g, "_");
  const cachePath = resolve(CACHE_DIR, `${safe}.json`);
  if (!REFRESH && existsSync(cachePath)) {
    const cached = JSON.parse(readFileSync(cachePath, "utf8")) as {
      rows: Row[];
    };
    return cached.rows;
  }
  const yf = new YahooFinance({ suppressNotices: ["yahooSurvey"] });
  const result = (await retryYahoo(
    () =>
      yf.chart(symbol, { period1: new Date(period1), interval: "1d" }) as Promise<{
        quotes?: Array<{
          date: Date;
          close: number | null;
          adjclose?: number | null;
        }>;
      }>,
    {
      onRetry: (attempt, err) =>
        console.error(
          `  retry ${symbol} chart attempt ${attempt}: ${(err as Error).message?.slice(0, 120)}`,
        ),
    },
  )) as { quotes?: Array<{ date: Date; close: number | null; adjclose?: number | null }> };
  const today = nyToday();
  const rows: Row[] = (result.quotes ?? [])
    .filter((q) => q.close !== null && q.close !== undefined && Number.isFinite(q.close))
    .map((q) => ({
      // NYSE daily bars are stamped at session open (UTC morning), so
      // the UTC date part is the exchange date.
      date: q.date.toISOString().slice(0, 10),
      close: q.close as number,
      adjclose: (q.adjclose ?? q.close) as number,
    }))
    .filter((r) => r.date < today)
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  mkdirSync(CACHE_DIR, { recursive: true });
  writeFileSync(
    cachePath,
    JSON.stringify({ symbol, retrievedAt: new Date().toISOString(), rows }),
    "utf8",
  );
  return rows;
}

function annualized(wealth: number[], dates: string[]): number {
  return cagrFromWealth(wealth, dates);
}

function annVol(daily: number[]): number {
  const mean = daily.reduce((a, b) => a + b, 0) / daily.length;
  const var_ =
    daily.reduce((a, b) => a + (b - mean) ** 2, 0) / (daily.length - 1);
  return Math.sqrt(var_) * Math.sqrt(252);
}

function corr(a: number[], b: number[]): number {
  const n = a.length;
  const ma = a.reduce((x, y) => x + y, 0) / n;
  const mb = b.reduce((x, y) => x + y, 0) / n;
  let num = 0;
  let va = 0;
  let vb = 0;
  for (let i = 0; i < n; i++) {
    num += (a[i]! - ma) * (b[i]! - mb);
    va += (a[i]! - ma) ** 2;
    vb += (b[i]! - mb) ** 2;
  }
  return num / Math.sqrt(va * vb);
}

const pct = (x: number, d = 2) => `${(100 * x).toFixed(d)}%`;

async function main() {
  console.log("=== regime-variants backtest — data ===");
  const [gspc, tr, irx, spxl] = await Promise.all([
    fetchDaily("^GSPC", "1986-01-01"),
    fetchDaily("^SP500TR", "1988-01-01"),
    fetchDaily("^IRX", "1986-01-01"),
    fetchDaily("SPXL", "2008-11-01"),
  ]);
  console.log(
    `  ^GSPC ${gspc.length} bars (${gspc[0]!.date} → ${gspc[gspc.length - 1]!.date})`,
  );
  console.log(
    `  ^SP500TR ${tr.length} bars (${tr[0]!.date} → ${tr[tr.length - 1]!.date})`,
  );
  console.log(`  ^IRX ${irx.length} bars, SPXL ${spxl.length} bars`);

  // 200d MA on the full ^GSPC series (price basis, shipped-rule basis).
  const maFull = smaSeries(
    gspc.map((r) => r.close),
    MA_WINDOW,
  );
  const maByDate = new Map<string, number | null>();
  gspc.forEach((r, i) => maByDate.set(r.date, maFull[i]!));
  const gspcCloseByDate = new Map(gspc.map((r) => [r.date, r.close]));

  // IRX forward-filled by trading date.
  const irxByDate = new Map(irx.map((r) => [r.date, r.close]));

  // TR daily returns keyed by bar date.
  const trRetByDate = new Map<string, number>();
  for (let i = 1; i < tr.length; i++) {
    trRetByDate.set(tr[i]!.date, tr[i]!.adjclose / tr[i - 1]!.adjclose - 1);
  }

  // Master bars: TR return + GSPC close + warmed MA all present.
  type Bar = { date: string; close: number; ma: number; trRet: number; rf: number };
  const bars: Bar[] = [];
  let lastRf = 0;
  for (const r of tr) {
    const rfRaw = irxByDate.get(r.date);
    if (rfRaw !== undefined && Number.isFinite(rfRaw)) lastRf = rfRaw;
    const close = gspcCloseByDate.get(r.date);
    const ma = maByDate.get(r.date);
    const trRet = trRetByDate.get(r.date);
    if (close === undefined || ma === null || ma === undefined || trRet === undefined)
      continue;
    bars.push({ date: r.date, close, ma, trRet, rf: lastRf });
  }
  console.log(
    `  master: ${bars.length} bars (${bars[0]!.date} → ${bars[bars.length - 1]!.date})`,
  );

  const dates = bars.map((b) => b.date);
  const closes = bars.map((b) => b.close);
  const mas: Array<number | null> = bars.map((b) => b.ma);
  const trDaily = bars.map((b) => b.trRet);
  const rfPct = bars.map((b) => b.rf);

  // ── instrument-model validation on SPXL ────────────────────────────
  console.log("\n=== instrument model: synthetic 3× vs SPXL ===");
  const spxlRetByDate = new Map<string, number>();
  for (let i = 1; i < spxl.length; i++) {
    spxlRetByDate.set(
      spxl[i]!.date,
      spxl[i]!.adjclose / spxl[i - 1]!.adjclose - 1,
    );
  }
  const common = bars.filter((b) => spxlRetByDate.has(b.date));
  const actual = common.map((b) => spxlRetByDate.get(b.date)!);
  let bestSpread = 0;
  let bestGap = Infinity;
  let bestCorr = 0;
  const valYears =
    (Date.parse(common[common.length - 1]!.date) -
      Date.parse(common[0]!.date)) /
    86400000 /
    365.25;
  for (const s of SPREAD_GRID) {
    const synth = common.map(
      (b) =>
        3 * b.trRet - (2 * (b.rf / 100 + s)) / 252 - LEV_ER / 252,
    );
    const prodSyn = synth.reduce((a, r) => a * (1 + r), 1);
    const prodAct = actual.reduce((a, r) => a * (1 + r), 1);
    const gap = prodSyn ** (1 / valYears) - prodAct ** (1 / valYears);
    const c = corr(synth, actual);
    console.log(
      `  spread ${(s * 10000).toFixed(0).padStart(3)} bps: ann gap ${(100 * gap).toFixed(2).padStart(6)} pp/yr, daily corr ${c.toFixed(4)}`,
    );
    if (Math.abs(gap) < Math.abs(bestGap)) {
      bestGap = gap;
      bestSpread = s;
      bestCorr = c;
    }
  }
  console.log(
    `  calibrated: spread ${(bestSpread * 10000).toFixed(0)} bps (gap ${(100 * bestGap).toFixed(2)} pp/yr, corr ${bestCorr.toFixed(4)})`,
  );
  if (bestCorr < 0.99 || Math.abs(bestGap) > 0.01) {
    console.error(
      "ABORT: instrument model failed validation (corr < 0.99 or |gap| > 1 pp/yr). No variant results.",
    );
    process.exit(1);
  }

  // ── variants ───────────────────────────────────────────────────────
  const variants: Array<{ id: string; label: string; v: Variant }> = [
    { id: "V0", label: "plain cross (shipped)", v: { kind: "plain" } },
    { id: "E05", label: "entry band +0.5%", v: { kind: "entryBand", band: 0.005 } },
    { id: "E10", label: "entry band +1%", v: { kind: "entryBand", band: 0.01 } },
    { id: "E20", label: "entry band +2%", v: { kind: "entryBand", band: 0.02 } },
    { id: "S05", label: "sym band ±0.5%", v: { kind: "symBand", band: 0.005 } },
    { id: "S10", label: "sym band ±1%", v: { kind: "symBand", band: 0.01 } },
    { id: "C2", label: "2-day confirm", v: { kind: "confirm", days: 2 } },
    { id: "C5", label: "5-day confirm", v: { kind: "confirm", days: 5 } },
    { id: "ME", label: "month-end eval", v: { kind: "monthEnd" } },
    { id: "SL", label: "MA slope 20d", v: { kind: "slope", lookback: 20 } },
  ];

  const windows: Array<{ id: string; from: string; to: string; decisional: boolean }> = [
    { id: "FULL", from: "0000", to: "9999", decisional: true },
    { id: "H1", from: "1989-01-01", to: "2007-12-31", decisional: true },
    { id: "H2", from: "2008-01-01", to: "9999", decisional: true },
    { id: "2015+", from: "2015-01-01", to: "9999", decisional: false },
  ];

  type Metrics = {
    cagr: number;
    maxDD: number;
    vol: number;
    flipsPerYr: number;
    shortRT: number;
    tim: number;
    mult: number;
  };

  function run(pos: boolean[], winFrom: string, winTo: string, lev: number, er: number): Metrics {
    const idx = bars
      .map((b, i) => i)
      .filter((i) => bars[i]!.date >= winFrom && bars[i]!.date <= winTo);
    const p = idx.map((i) => pos[i]!);
    const t = idx.map((i) => trDaily[i]!);
    const r = idx.map((i) => rfPct[i]!);
    const d = idx.map((i) => dates[i]!);
    const baseIdx = idx[0]! - 1;
    const span = [baseIdx >= 0 ? dates[baseIdx]! : d[0]!, ...d];
    const { wealth } = simulateSleeve({
      pos: p,
      trDaily: t,
      rfAnnualPct: r,
      leverage: lev,
      erAnnual: er,
      borrowSpreadAnnual: bestSpread,
      offErAnnual: OFF_ER,
      switchCost: SWITCH_COST,
    });
    const daily = wealth.map((w, i) => (i ? w / wealth[i - 1]! - 1 : w - 1));
    const years =
      (Date.parse(span[span.length - 1]!) - Date.parse(span[0]!)) / 86400000 / 365.25;
    const st = switchStats(p);
    return {
      cagr: annualized(wealth, span),
      maxDD: maxDrawdown(wealth),
      vol: annVol(daily),
      flipsPerYr: st.switches / years,
      shortRT: st.shortRoundTrips,
      tim: p.filter(Boolean).length / p.length,
      mult: wealth[wealth.length - 1]!,
    };
  }

  const allIn = bars.map(() => true);
  const allOut = bars.map(() => false);

  for (const lag of [1, 2]) {
    console.log(`\n=== results — execution lag ${lag} ${lag === 1 ? "(decisional)" : "(robustness)"} ===`);
    const metricsByVariant = new Map<string, Map<string, Metrics>>();
    for (const { id, v } of variants) {
      const sig = signalSeries(v, closes, mas, dates);
      const pos = applyLag(sig, lag, false);
      const m = new Map<string, Metrics>();
      for (const w of windows) m.set(w.id, run(pos, w.from, w.to, 3, LEV_ER));
      metricsByVariant.set(id, m);
    }
    const bench = new Map<string, Map<string, Metrics>>([
      ["3xBH", new Map(windows.map((w) => [w.id, run(allIn, w.from, w.to, 3, LEV_ER)]))],
      ["1xBH", new Map(windows.map((w) => [w.id, run(allIn, w.from, w.to, 1, ONEX_ER)]))],
      ["BIL", new Map(windows.map((w) => [w.id, run(allOut, w.from, w.to, 3, LEV_ER)]))],
    ]);

    for (const w of windows) {
      console.log(`\n-- window ${w.id}${w.decisional ? "" : " (context only)"} --`);
      console.log(
        "variant".padEnd(24) +
          "CAGR".padStart(8) +
          "maxDD".padStart(8) +
          "vol".padStart(8) +
          "flips/yr".padStart(10) +
          "shortRT".padStart(9) +
          "TIM".padStart(7) +
          "multiple".padStart(12),
      );
      const printRow = (label: string, m: Metrics) =>
        console.log(
          label.padEnd(24) +
            pct(m.cagr).padStart(8) +
            pct(m.maxDD, 1).padStart(8) +
            pct(m.vol, 1).padStart(8) +
            m.flipsPerYr.toFixed(1).padStart(10) +
            String(m.shortRT).padStart(9) +
            pct(m.tim, 0).padStart(7) +
            `${m.mult >= 100 ? m.mult.toFixed(0) : m.mult.toFixed(1)}×`.padStart(12),
        );
      for (const { id, label } of variants)
        printRow(`${id} ${label}`, metricsByVariant.get(id)!.get(w.id)!);
      for (const [id, m] of bench) printRow(`-- ${id}`, m.get(w.id)!);
    }

    // PASS evaluation vs V0 across decisional windows.
    console.log(`\n-- pass rule vs V0 (lag ${lag}) --`);
    const v0 = metricsByVariant.get("V0")!;
    for (const { id } of variants) {
      if (id === "V0") continue;
      const verdicts = windows
        .filter((w) => w.decisional)
        .map((w) => {
          const m = metricsByVariant.get(id)!.get(w.id)!;
          const b = v0.get(w.id)!;
          const flipsOk = m.flipsPerYr <= 0.75 * b.flipsPerYr;
          const cagrOk = m.cagr >= b.cagr - 0.0025;
          const ddOk = m.maxDD <= b.maxDD + 0.01;
          return { w: w.id, flipsOk, cagrOk, ddOk, all: flipsOk && cagrOk && ddOk };
        });
      const pass = verdicts.every((v) => v.all);
      const detail = verdicts
        .map(
          (v) =>
            `${v.w}:${v.all ? "ok" : [v.flipsOk ? "" : "flips", v.cagrOk ? "" : "cagr", v.ddOk ? "" : "dd"].filter(Boolean).join("+")}`,
        )
        .join("  ");
      console.log(`  ${id.padEnd(4)} ${pass ? "PASS" : "fail"}   ${detail}`);
    }
  }

  // ── today's status per variant (unlagged signal state) ─────────────
  console.log("\n=== today (after last completed close) ===");
  const lastBar = bars[bars.length - 1]!;
  console.log(
    `  last close ${lastBar.close.toFixed(2)} (${lastBar.date}), 200d MA ${lastBar.ma.toFixed(2)}, distance ${pct(lastBar.close / lastBar.ma - 1)}`,
  );
  for (const { id, label, v } of variants) {
    const sig = signalSeries(v, closes, mas, dates);
    const state = sig[sig.length - 1]!;
    let note = "";
    if (v.kind === "entryBand" || v.kind === "symBand") {
      note = state
        ? ` (exit below ${(v.kind === "symBand" ? lastBar.ma * (1 - v.band) : lastBar.ma).toFixed(2)})`
        : ` (enter above ${(lastBar.ma * (1 + v.band)).toFixed(2)})`;
    }
    console.log(`  ${id.padEnd(4)} ${label.padEnd(22)} ${state ? "IN (risk-on)" : "OUT (risk-off)"}${note}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
