#!/usr/bin/env tsx
/**
 * Top-N (rank-band) experiment for the basket design (2026-11-29).
 * Question (user): holding only the top 10 / top 25 / top 50 names by
 * composite, which enter/exit RANKS should the hysteresis band use for
 * each scheme — the FTSE-100 90/111 structure (buy at rank <=
 * enterRank, sell only past exitRank)?
 *
 * Reuses the panels built by scripts/backtest-band.ts
 * (tmp/band-live-panel.json, tmp/band-pit-panel.json) — run that with
 * --rebuild-panel first if they are missing. Eligibility is the
 * production definition (§4 floor + model-incompatible industries
 * removed); ranks are over the eligible cohort, ties broken by symbol.
 *
 * Pre-registered selection rule (written BEFORE results were seen):
 * for each N, over the PIT full window, feasible = grid cells with
 *   (a) avgHeldCount within [0.8*N, 1.3*N] — it must still be a
 *       "top N" basket, not a drifted superset, and
 *   (b) EW annualized >= line-N EW annualized - 0.75 pp — no material
 *       return give-up vs the memoryless top-N rule.
 * recommended = the feasible cell with the fewest policy trades/yr;
 * ties -> smaller |avgHeldCount - N|; then wider gap (exit - enter).
 * Live mode is confirmatory for churn only (7-month span).
 *
 * Usage:
 *   npx tsx scripts/backtest-topn.ts --live
 *   npx tsx scripts/backtest-topn.ts --pit [--years 12]
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  simulateTopN,
  type PanelDate,
  type TopNPolicy,
  type TopNSimResult,
} from "./band-policy.js";
import { priceAtOrAfter, pullHistory } from "./backtest.js";

// ─── Panel shapes (mirrors backtest-band.ts) ─────────────────────────────

type PanelRow = { s: string; c: number; mc: number; r: number };
type BandPanelDate = { date: string; rows: PanelRow[] };
type BandPanel = {
  mode: "live" | "pit";
  builtAt: string;
  meta: string;
  dates: BandPanelDate[];
};

type WindowSpec = { name: string; start: string; end: string };

// ─── Scheme grid ─────────────────────────────────────────────────────────

type Scheme = { n: number; enters: number[]; exits: number[] };

const SCHEMES: Scheme[] = [
  { n: 10, enters: [10, 9, 8], exits: [10, 11, 12, 14, 15, 20] },
  { n: 25, enters: [25, 23, 20], exits: [25, 28, 30, 34, 38, 50] },
  { n: 50, enters: [50, 45, 40], exits: [50, 55, 60, 68, 75, 100] },
];

function policiesFor(scheme: Scheme): TopNPolicy[] {
  const out: TopNPolicy[] = [];
  for (const enter of scheme.enters) {
    for (const exit of scheme.exits) {
      out.push({
        name: `top${scheme.n}-${enter}-${exit}`,
        enterRank: enter,
        exitRank: exit,
      });
    }
  }
  return out;
}

// ─── Metrics ─────────────────────────────────────────────────────────────

function yearsBetween(aIso: string, bIso: string): number {
  const a = new Date(`${aIso}T00:00:00Z`).getTime();
  const b = new Date(`${bIso}T00:00:00Z`).getTime();
  return (b - a) / (365.25 * 24 * 3600 * 1000);
}

function annualize(cumulative: number, years: number): number {
  if (years <= 0) return 0;
  return Math.pow(1 + cumulative, 1 / years) - 1;
}

type TopNMetrics = {
  policy: TopNPolicy;
  nDates: number;
  years: number;
  ewAnnualized: number;
  cwAnnualized: number;
  avgHeldCount: number;
  avgHeldRank: number;
  policyTradesPerYear: number;
  reentriesPerYear: number;
};

/** Compound EW/CW over the held sets inside a window (same leg
 * semantics as backtest-band.ts: each date's return is the forward leg
 * to the next panel date; the final date only closes the last leg). */
function compoundHeld(
  panel: BandPanel,
  window: WindowSpec,
  member: (date: string, row: PanelRow) => boolean,
): { ew: number; cw: number; nDates: number; firstDate: string | null; lastDate: string | null } {
  let ew = 1;
  let cw = 1;
  let nDates = 0;
  let firstDate: string | null = null;
  let lastDate: string | null = null;
  for (let i = 0; i < panel.dates.length - 1; i += 1) {
    const d = panel.dates[i]!;
    if (d.date < window.start || d.date > window.end) continue;
    const members = d.rows.filter(
      (row) => member(d.date, row) && Number.isFinite(row.r),
    );
    nDates += 1;
    if (firstDate === null) firstDate = d.date;
    lastDate = panel.dates[i + 1]!.date;
    if (members.length === 0) continue;
    const ewLeg = members.reduce((a, row) => a + row.r, 0) / members.length;
    const totalCap = members.reduce((a, row) => a + (row.mc > 0 ? row.mc : 0), 0);
    const cwLeg =
      totalCap > 0
        ? members.reduce(
            (a, row) => a + (row.mc > 0 ? (row.mc / totalCap) * row.r : 0),
            0,
          )
        : ewLeg;
    ew *= 1 + ewLeg;
    cw *= 1 + cwLeg;
  }
  return { ew: ew - 1, cw: cw - 1, nDates, firstDate, lastDate };
}

function metricsFor(
  panel: BandPanel,
  window: WindowSpec,
  sim: TopNSimResult,
): TopNMetrics {
  const held = (date: string, row: PanelRow): boolean =>
    sim.heldByDate.get(date)?.has(row.s) ?? false;
  const kept = compoundHeld(panel, window, held);
  const years =
    kept.firstDate && kept.lastDate ? yearsBetween(kept.firstDate, kept.lastDate) : 0;

  // Held-count / held-rank averages over the window's dates (ranks
  // recomputed per date with the simulator's tie-break).
  let countSum = 0;
  let rankMeanSum = 0;
  let nDatesAll = 0;
  let nDatesWithHeld = 0;
  for (const d of panel.dates) {
    if (d.date < window.start || d.date > window.end) continue;
    const heldSet = sim.heldByDate.get(d.date);
    if (!heldSet) continue;
    nDatesAll += 1;
    countSum += heldSet.size;
    if (heldSet.size === 0) continue;
    const sorted = [...d.rows].sort(
      (a, b) => b.c - a.c || (a.s < b.s ? -1 : 1),
    );
    let rankSum = 0;
    for (let i = 0; i < sorted.length; i += 1) {
      if (heldSet.has(sorted[i]!.s)) rankSum += i + 1;
    }
    rankMeanSum += rankSum / heldSet.size;
    nDatesWithHeld += 1;
  }

  const inWindow = (d: string): boolean => d >= window.start && d <= window.end;
  const policyTrades = sim.events.filter(
    (e) => inWindow(e.date) && (e.kind === "policy-sell" || e.kind === "policy-buy"),
  ).length;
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

  return {
    policy: sim.policy,
    nDates: kept.nDates,
    years,
    ewAnnualized: annualize(kept.ew, years),
    cwAnnualized: annualize(kept.cw, years),
    avgHeldCount: nDatesAll > 0 ? countSum / nDatesAll : 0,
    avgHeldRank: nDatesWithHeld > 0 ? rankMeanSum / nDatesWithHeld : 0,
    policyTradesPerYear: years > 0 ? policyTrades / years : 0,
    reentriesPerYear: years > 0 ? reentries / years : 0,
  };
}

// ─── SPY benchmark (PIT) ─────────────────────────────────────────────────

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

function toSimPanel(panel: BandPanel): PanelDate[] {
  return panel.dates.map((d) => ({
    date: d.date,
    eligible: d.rows.map((row) => ({ symbol: row.s, composite: row.c })),
  }));
}

async function report(panel: BandPanel, windows: WindowSpec[], years: number): Promise<string> {
  const simPanel = toSimPanel(panel);
  const out: string[] = [];
  out.push(`# Top-N rank-band experiment — ${panel.mode} mode`);
  out.push("");
  out.push(`Panel: ${panel.meta}; ${panel.dates.length} dates; built ${panel.builtAt}.`);
  out.push("");

  // Baselines once per window.
  for (const window of windows) {
    const holdAll = compoundHeld(panel, window, () => true);
    const yrs =
      holdAll.firstDate && holdAll.lastDate
        ? yearsBetween(holdAll.firstDate, holdAll.lastDate)
        : 0;
    const spy = panel.mode === "pit" ? await spyAnnualized(window, panel, years) : null;
    out.push(
      `Baseline ${window.name}: hold-all-eligible EW ${pct(annualize(holdAll.ew, yrs))}/yr, ` +
        `CW ${pct(annualize(holdAll.cw, yrs))}/yr` +
        (spy !== null ? `; SPY ${pct(spy)}/yr` : "") +
        ` (${holdAll.nDates} decision dates, ${yrs.toFixed(2)}y)`,
    );
  }
  out.push("");

  type CellResult = { scheme: Scheme; metrics: Map<string, TopNMetrics[]> };
  const cellResults: CellResult[] = [];

  for (const scheme of SCHEMES) {
    const policies = policiesFor(scheme);
    const sims = policies.map((p) => simulateTopN(simPanel, p));
    const metricsByWindow = new Map<string, TopNMetrics[]>();
    for (const window of windows) {
      metricsByWindow.set(
        window.name,
        sims.map((sim) => metricsFor(panel, window, sim)),
      );
    }
    cellResults.push({ scheme, metrics: metricsByWindow });

    for (const window of windows) {
      const ms = metricsByWindow.get(window.name)!;
      const line = ms.find(
        (m) => m.policy.enterRank === scheme.n && m.policy.exitRank === scheme.n,
      )!;
      out.push(`## top-${scheme.n} — ${window.name}`);
      out.push("");
      out.push(
        "| enter/exit | avg held | avg rank | EW ann. | ΔEW vs line | CW ann. | ΔCW vs line | trades/yr | rebuys/yr |",
      );
      out.push("|---|---|---|---|---|---|---|---|---|");
      for (const m of ms) {
        const label =
          m.policy.enterRank === scheme.n && m.policy.exitRank === scheme.n
            ? `**${m.policy.enterRank}/${m.policy.exitRank}** (line)`
            : `${m.policy.enterRank}/${m.policy.exitRank}`;
        out.push(
          `| ${label} | ${m.avgHeldCount.toFixed(1)} | ${m.avgHeldRank.toFixed(1)} | ` +
            `${pct(m.ewAnnualized)} | ${pct(m.ewAnnualized - line.ewAnnualized)} | ` +
            `${pct(m.cwAnnualized)} | ${pct(m.cwAnnualized - line.cwAnnualized)} | ` +
            `${m.policyTradesPerYear.toFixed(1)} | ${m.reentriesPerYear.toFixed(1)} |`,
        );
      }
      out.push("");
    }

    // Live mode: final-date holdings for the line and one mid band,
    // so the schemes are concrete.
    if (panel.mode === "live") {
      const lastDate = panel.dates[panel.dates.length - 1]!.date;
      const show: Array<[number, number]> =
        scheme.n === 10
          ? [[10, 10], [9, 15]]
          : scheme.n === 25
            ? [[25, 25], [23, 38]]
            : [[50, 50], [45, 75]];
      for (const [enter, exit] of show) {
        const sim = sims.find(
          (s) => s.policy.enterRank === enter && s.policy.exitRank === exit,
        )!;
        const held = [...(sim.heldByDate.get(lastDate) ?? [])].sort();
        out.push(
          `Holdings ${lastDate} under ${enter}/${exit} (${held.length}): ${held.join(" ")}`,
        );
      }
      out.push("");
    }
  }

  // Pre-registered selection (PIT only — see header).
  if (panel.mode === "pit") {
    out.push(`## Recommended bands (pre-registered rule, PIT full window)`);
    out.push("");
    for (const { scheme, metrics } of cellResults) {
      const full = metrics.get("full")!;
      const line = full.find(
        (m) => m.policy.enterRank === scheme.n && m.policy.exitRank === scheme.n,
      )!;
      const feasible = full.filter(
        (m) =>
          m.avgHeldCount >= 0.8 * scheme.n &&
          m.avgHeldCount <= 1.3 * scheme.n &&
          m.ewAnnualized >= line.ewAnnualized - 0.0075,
      );
      feasible.sort(
        (a, b) =>
          a.policyTradesPerYear - b.policyTradesPerYear ||
          Math.abs(a.avgHeldCount - scheme.n) - Math.abs(b.avgHeldCount - scheme.n) ||
          (b.policy.exitRank - b.policy.enterRank) -
            (a.policy.exitRank - a.policy.enterRank),
      );
      const pick = feasible[0];
      out.push(
        `top-${scheme.n}: ${feasible.length}/${full.length} cells feasible; ` +
          (pick
            ? `recommended **${pick.policy.enterRank}/${pick.policy.exitRank}** — ` +
              `${pick.policyTradesPerYear.toFixed(1)} trades/yr (line ${line.policyTradesPerYear.toFixed(1)}), ` +
              `avg held ${pick.avgHeldCount.toFixed(1)}, EW ${pct(pick.ewAnnualized)} (line ${pct(line.ewAnnualized)})`
            : `no feasible cell`),
      );
    }
    out.push("");
  }

  return out.join("\n");
}

// ─── Main ────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const live = argv.includes("--live");
  const pit = argv.includes("--pit");
  const yearsIdx = argv.indexOf("--years");
  const years = yearsIdx >= 0 ? parseInt(argv[yearsIdx + 1] ?? "12", 10) : 12;
  if (live === pit) {
    console.error("usage: backtest-topn (--live | --pit) [--years N]");
    process.exit(2);
  }

  const panelPath = resolve(
    process.cwd(),
    `tmp/band-${live ? "live" : "pit"}-panel.json`,
  );
  if (!existsSync(panelPath)) {
    console.error(
      `${panelPath} missing — build it first: npx tsx scripts/backtest-band.ts --${live ? "live" : "pit"} --rebuild-panel`,
    );
    process.exit(2);
  }
  const panel = JSON.parse(readFileSync(panelPath, "utf8")) as BandPanel;
  console.log(
    `using panel ${panelPath} (${panel.dates.length} dates, built ${panel.builtAt})`,
  );

  const windows: WindowSpec[] = live
    ? [{ name: "full", start: "2000-01-01", end: "2099-01-01" }]
    : [
        { name: "pre-COVID", start: "2015-01-01", end: "2018-12-31" },
        { name: "COVID", start: "2019-01-01", end: "2022-12-31" },
        { name: "recent", start: "2023-01-01", end: "2099-01-01" },
        { name: "full", start: "2015-01-01", end: "2099-01-01" },
      ];

  const md = await report(panel, windows, years);
  const reportPath = resolve(
    process.cwd(),
    `tmp/band-topn-report-${live ? "live" : "pit"}.md`,
  );
  writeFileSync(reportPath, md, "utf8");
  console.log(md);
  console.log(`report written to ${reportPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
