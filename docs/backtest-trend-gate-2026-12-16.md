# Trend-gate backtest — 2026-12-16

**Question.** Does a simple trend condition, used as a pass/fail gate on
names the ranker already treats as eligible, reduce the loss tail
without giving up return? This is not "does momentum predict returns"
(it does not, here — the 12-1 factor failed every IC cell and the
momentum-on preset was rejected). It is "does *this cheap stock has
stopped falling* remove some of the worst outcomes" — the outcomes that
hurt a cash-secured-put seller.

**Answer: yes.** All four trend gates are **SUPPORTED** under the
pre-registered verdict rule on the eligible population, and the G0
momentum control is **not** — the effect is specifically a left-tail
screen, not a repackaged return factor. This is the first defensive
overlay in four campaigns to survive the house robustness battery
(H10, §4-floor variants, factor normalization, and FV-band gating all
died here).

## Data and design

- Panel: `tmp/band-pit-panel.json` exactly as built by
  `backtest-band.ts --pit` — **144 PIT month-ends, 2014-11-30 →
  2026-10-31**, PIT S&P membership with 134 delisted names recovered,
  production ranker (DEFAULT_WEIGHTS), production eligibility. 483
  unique symbols; **40,246 (date, name) observations**.
- Prices: the same `tmp/backtest-cache` daily charts the panel was
  built from, cache-merged forward to 2026-12-15 (483/483 refreshed,
  0 failures). **Daily closes, point-in-time** — signals use only bars
  at or before each signal date; G1's primary form is monthly
  (10-month SMA of month-end closes) per the design, with the 200-day
  daily variant reported alongside.
- Price bases: G1/G3 on split-adjusted raw closes (price basis);
  G2/G0 and all forward returns on dividend-adjusted closes
  (total-return basis); the trough outcome on raw closes.
- Pure gate functions: `packages/ranking/src/backtest/trend-gates.ts`
  (18 unit tests: at-threshold ties, insufficient history, delisted
  truncated series, partial newest bar).
- Statistics: per-date-averaged pass-vs-fail differences; dual cluster
  bootstraps (by date via `bootstrapMeanCi`, by symbol via cluster
  resampling); shuffled-label null via `runShuffleNull` (1000
  iterations, pass rate preserved per date); FDR survivors-vs-chance
  check mirroring `falseDiscoveryCheck`. Full pre-registration in the
  script header of `scripts/backtest-trend-gate.ts`; full tables in
  `tmp/trend-gate-report.md`.

**Deviations forced by the panel** (both anticipated by the brief):

1. **Target-touch vs PIT p25 is omitted** — the panel carries no
   point-in-time fair values.
2. The portfolio view compounds the panel's own 1-month legs, which end
   in practice at 2026-03 (the panel's forward returns are NaN after
   2026-04 because its charts ended 2026-04-22 when it was built).
   One amendment was made after the first run: legs where fewer than
   10 population names carry a finite panel return are skipped — the
   post-2026-04 dates held 1–2 straggler names and those single-name
   legs polluted compounding. Verdicts never read the portfolio view.
3. Forward 12m outcomes are complete through signal date 2025-11-30,
   36m through 2023-11-30 (cache horizon 2026-12-15); later signal
   dates contribute signals and coverage only, never guessed outcomes.

## Gates

| gate | definition (signal-date information only) |
|---|---|
| G1m | price ≥ 10-month SMA of month-end closes (primary) |
| G1d | price ≥ 200-day SMA of daily closes (variant) |
| G2 | trailing 6-month total return > 0 |
| G3 | price within 25% of trailing 12-month high |
| G0 | control: 12-1 momentum above the date's cross-sectional median |

## Headline results — eligible population, full window (2015-01 → )

Per-date-averaged, pass vs fail on the same date. "Tail" = share with
forward 12m total return < −25%; "trough" = share whose lowest daily
close in the next 12m sat > 35% below the signal price.

| gate | coverage | tail pass | tail fail | Δtail (pp) | trough pass | trough fail | Δtrough (pp) | Δ mean excess-12m (pp) | median excess-12m p/f |
|---|---|---|---|---|---|---|---|---|---|
| G1m | 60.5% | 7.0% | 11.0% | **+4.0** | 10.2% | 16.2% | **+6.0** | +0.4 | −1.5 / −2.6 |
| G1d | 60.5% | 7.0% | 11.1% | +4.1 | 10.2% | 16.3% | +6.1 | +0.6 | −1.5 / −2.6 |
| G2 | 62.4% | 7.2% | 11.2% | +4.0 | 10.4% | 16.3% | +5.9 | +0.3 | −1.6 / −2.5 |
| G3 | 83.6% | 6.9% | 17.5% | **+10.6** | 10.4% | 26.9% | **+16.6** | +1.1 | −1.9 / −2.6 |
| G0 | 49.9% | 7.5% | 9.2% | +1.7 | 10.4% | 14.4% | +4.1 | **−1.0** | −2.3 / −1.5 |

Read G3 as a veto: it fails only ~16% of eligible names, and that
sixteenth is the disaster bucket — a 17.5% tail rate and a 26.9%
chance of sitting > 35% under the entry price within a year.

## Regime breakdown (Δtail12, eligible)

| gate | pre-COVID 2015-18 | COVID 2019-22 | recent 2023-26 | same-sign |
|---|---|---|---|---|
| G1m | +3.2 | +4.3 | +4.8 | 3/3 |
| G1d | +3.2 | +4.4 | +4.7 | 3/3 |
| G2 | +3.8 | +3.6 | +4.6 | 3/3 |
| G3 | +10.6 | +11.4 | +9.7 | 3/3 |
| G0 | +1.2 | +1.4 | +3.0 | 3/3 |

The tail reduction is regime-stable. The *return* side is not: in the
COVID window, failing names outperformed passing names by 2.0–2.8 pp
at 12m (buying crashed names in the 2020 recovery paid), while in
2023-26 passing names won by 3.5–4.8 pp. The full-window ≈ 0 return
difference is an average of those offsets, not a per-period free lunch.

## Robustness (eligible, full window)

| gate | Δtail12 (pp) | 95% CI by date | 95% CI by symbol | shuffled-null p95 | trimmed Δtail12 | trimmed Δex12 |
|---|---|---|---|---|---|---|
| G1m | 4.01 | [3.00, 5.12] | [2.81, 5.26] | 0.53 | 3.84 | −0.22 |
| G1d | 4.05 | [3.01, 5.11] | [2.83, 5.32] | 0.53 | 3.86 | −0.09 |
| G2 | 3.95 | [2.89, 5.05] | [2.70, 5.16] | 0.54 | 3.78 | −0.33 |
| G3 | 10.61 | [8.70, 12.56] | [8.10, 13.49] | 0.72 | 10.58 | 0.59 |
| G0 | 1.72 | [0.67, 2.87] | [0.66, 2.82] | 0.50 | 1.74 | −0.91 |

- Every real Δtail12 sits at the 100th percentile of its own
  shuffled null — 7–15× the null's 95th percentile, a margin that
  overlapping-window autocorrelation cannot plausibly close.
- Trimming the extreme 1% of outcomes per group barely moves the tail
  reduction (it is a broad-tail effect, not a few blowups). It does
  erase the small mean-return edge (+0.4 → −0.2 pp for G1m): after
  trimming, the right reading is "tail reduction at roughly zero mean
  return cost", not "tail reduction plus alpha".
- The 36m excess edge on the eligible population survives trimming
  (G1m +5.7 → +4.1 pp); on the top quintile it collapses (+6.2 →
  +0.1 pp) — the same extreme-winner artifact the 2026-12 pilot saw
  (WDC/INTC-type outcomes), now visible in-panel.
- FDR: 25 of 32 pre-registered cells beat their null's 95th
  percentile vs 1.6 expected by chance (ratio 15.6 → **real-signal**
  by the `falseDiscoveryCheck` convention).

## Top-quintile population (context, not a verdict target)

Gating the ranker's top 20% is a different story: Δtail12 shrinks to
~2.5 pp (G1m/G2), the pre-COVID sign flips negative, and the mean
excess-12m of passers runs −1.3 to −2.6 pp *below* failers (G2's
by-date CI excludes zero). The top of the composite is "cheap and
hated" by construction; demanding a confirmed uptrend there costs
return for modest tail relief. G3 is the exception that keeps 3/3
regime signs (+7.0 pp Δtail12) but still pays −2.6 pp in mean excess.
The gate belongs on the *eligible* universe as a veto, not inside the
top of the ranking.

## Portfolio view (EW monthly-rebalanced, panel legs through 2026-03)

| portfolio (eligible, full window) | ann. return | ann. vol | max DD | avg monthly one-way turnover |
|---|---|---|---|---|
| ungated (277 names avg) | 11.24% | 15.99% | −24.6% | 1.0% |
| G1m pass (167) | 11.92% | 14.02% | −19.8% | 17.5% |
| G1d pass (167) | 11.92% | 14.08% | −19.9% | 17.6% |
| G2 pass (172) | 12.12% | 14.71% | −22.3% | 17.4% |
| G3 pass (231) | 10.96% | 14.42% | −21.7% | 5.9% |
| G0 pass (138) | 11.94% | 14.86% | −21.1% | 14.2% |

As a portfolio, the gated sets earn about the same as holding
everything, at ~2 pp lower volatility and ~5 pp shallower max
drawdown — bought with 17× the turnover for G1/G2 (G3 is far cheaper
to run at 5.9%/month because it flips rarely). That trade-off is why
the natural use is a *veto at entry* (which trades only when you were
about to trade anyway), not a standing portfolio rule. Side-finding:
removing the degenerate post-2026-04 legs also corrects the ungated
eligible-EW full-window figure to 11.2%/yr — the band/top-N reports'
hold-all numbers (14.75%/yr) were inflated by the same 1-name
straggler legs; their *relative* policy comparisons shared those legs
and stand.

## Verdicts (pre-registered rule, eligible population, full window)

- **G1m — SUPPORTED.** Δtail12 +4.0 pp (≥ 3 pp bar), both bootstrap
  CIs exclude zero, 3/3 regimes same sign, mean excess +0.4 pp (bar:
  ≥ −1 pp), 7.5× the null p95, survives trimming (3.8 pp). The
  classic 10-month rule does on single names what it does on indexes:
  it skips part of the left tail.
- **G1d — SUPPORTED.** Statistically indistinguishable from G1m
  (+4.05 vs +4.01 pp); the extra precision of 200 daily closes buys
  nothing over month-end closes. Monthly form preferred (fewer flips).
- **G2 — SUPPORTED.** +3.95 pp, the weakest of the three real gates
  but passes every condition. Largely the same signal as G1 (a name
  above its 10-month SMA usually has a positive 6-month return).
- **G3 — SUPPORTED, and the standout.** +10.6 pp tail reduction and
  +16.6 pp trough reduction at 84% coverage: as a veto it discards
  only ~1 name in 6, and that bucket holds most of the disasters. Its
  coverage breached the 85% flag in pre-COVID (87.7%) — in calm
  markets it vetoes almost nobody, so expect its protection to be
  episodic by construction.
- **G0 — not supported (as designed).** The relative-momentum control
  fails the ≥3 pp bar (+1.7 pp) and costs exactly the −1.0 pp return
  bar. The pipeline can detect weak effects, and the trend gates are
  not median-momentum in disguise: an *absolute* "has stopped
  falling" condition carries the tail information; a *relative*
  "fell less than the median" condition does not.

## Why this contradicts the pilot

The 2026-12 pilot (8 quarter-ends, Dec 2024 → Sep 2026, one regime,
quarter-end prices) found nothing reliable, and its medians slightly
favored trend-failers. On this panel the medians favor passers in
every supported gate (e.g. G1m −1.5 vs −2.6 pp), and the effect holds
in all three regimes. The pilot's window was simply too short to see
a tail-rate difference of 4 pp on a ~10% base rate with ~2 effective
years of data; its "extreme winners drive everything" observation was
real but applies to the *36m top-quintile mean*, not to the tail
rates (which trim-survive).

## Caveats

**The most important one:** the gate's return cost is concentrated in
V-shaped recoveries — in the COVID window, names failing the gate beat
passers by 2–3 pp at 12m, because the best value entries of that era
were falling knives that recovered. A put-selling workflow that uses
this as a hard veto would have skipped those entries. The full-window
"no return give-up" is an average of regimes that offset; in any
single recovery year the veto will look expensive. Secondary caveats:
12-month forward windows overlap across adjacent month-ends, so the
date-bootstrap CIs overstate precision (the null-margin, not the CI,
is the load-bearing evidence); delisted-name forward returns are
marked at the last cached print (no delisting-proceeds data); and the
panel's eligibility is the production rule, so none of this speaks to
names outside it.

## If surfaced as a flag (not implemented)

A later change could compute G1m (and/or G3) at refresh time per
eligible name — a ~15-month daily chart pull per name in ingest,
mirroring the market-regime step — and attach a
`trend: { aboveSma10m, pctOf12mHigh }` block to each snapshot row,
rendered as a small chip near the assignment-risk chip on the Plan
screen. The engine's role stays advisory (the user vetoes CSP entries
manually); nothing in ranking, weights, or bucketing would read it.

---

*Script: `scripts/backtest-trend-gate.ts` (pre-registration in
header); gates: `packages/ranking/src/backtest/trend-gates.ts`;
full tables: `tmp/trend-gate-report.md`. Seeds fixed (mulberry32,
seed 1); 1000-iteration nulls and bootstraps.*
