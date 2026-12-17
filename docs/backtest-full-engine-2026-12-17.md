# Full-engine backtest — 2026-12-17

**Question.** The app now shows the whole engine per stock at a
glance: production eligibility + ranking, a **Value** dot (conservative
fair-value tail p25 above price), a **Trend** dot (10-month SMA and
near-52-week-high gates), and the market-level Risk On/Off light. What
did that combined entry read — each dot alone, both together, and
under the market light — actually say about forward outcomes,
point-in-time, over 12 years?

**Answer: the dots mean exactly what the spec says they mean, and no
more.** The Trend dot is re-confirmed as a genuine tail screen
(Δtail12 +4.2 pp, 3/3 regimes, ~zero return cost). The Value dot is
valuation *framing* with **no safety content — measured directly for
the first time, it is mildly anti-safety** (value-green names hit the
−25% tail ~2.9 pp *more* often and sit >35% underwater ~5.3 pp more
often; CIs exclude zero). And the natural compound read — "enter when
both dots are green" — is **not supported**: the pair inherits the
value dot's adverse selection, covers only ~6% of the eligible
universe (~16 names), and shows no tail reduction over the rest. The
app's presentation (two *independent* advisory answers) is the correct
one; a combined green-light rule would overclaim.

## Data and design

- Panel: `tmp/band-pit-panel.json` exactly as rebuilt 2026-12-16 —
  **144 PIT month-ends, 2014-12-31 → 2026-11-30**, PIT S&P membership
  with 134 delisted recovered, production ranker (DEFAULT_WEIGHTS),
  production eligibility. **40,474 (date, name) observations.**
- Prices: the same `tmp/backtest-cache` daily charts (horizon
  2026-12-15). The SPY series needed a one-off cache-merge to
  2026-12-16 — it is not a panel symbol, so the trend-gate refresh had
  left it at 2026-04-22 (trap noted for future runs).
- **New input — PIT fair-value sidecar**
  (`tmp/full-engine-fv-sidecar.json`, built by
  `backtest-full-engine.ts --build-fv`): for every panel (date,
  symbol), the production `fairValueFor(subject, universeAtDate)` on
  EDGAR-synthesized point-in-time snapshots built by the same pipeline
  as the panel itself (same caches, PIT membership, delisted recovery,
  split threading). **0 of 40,474 subjects failed to synthesize; 98.3%
  carry a fair-value range.** Fidelity spot-checks: DECK Dec-2024 p25
  $68 (post-split-fix family, not the broken $35); DECK Nov-2026 p25
  $123.3 vs the app's live $124; value-green count at 2026-11-30 (62)
  matches the app's live 65.
- Signals mirror the shipped semantics exactly, via tested pure
  functions (`packages/ranking/src/backtest/engine-signals.ts`):
  VALUE = `upsideToP25Pct > 0` (ties red); TREND = G1m ∧ G3 with the
  shipped null precedence (either-false → fail, both-true → pass, else
  null); ENGINE = both dots green with the same precedence. Nulls are
  excluded from comparisons (the practical variant — unknowns counted
  as not-both-green — moves nothing: Δtail12 −1.13 vs −1.07 pp).
- Statistics identical to the trend-gate run: per-date-averaged
  pass-vs-fail differences, MIN_SIDE 5, windows full / pre-COVID /
  COVID / recent, [1%,99%] trimming, dual cluster bootstraps, 1000-
  iteration within-date shuffled nulls, seeded mulberry32 (seed 1).
  Full pre-registration in the script header of
  `scripts/backtest-full-engine.ts`; full tables in
  `tmp/full-engine-report.md`.

## The five pre-registered cells (eligible population)

| cell | question | coverage |
|---|---|---|
| E1 | ENGINE: both dots green vs rest | 5.9% |
| E2 | VALUE dot alone | 17.6% |
| E3 | TREND dot alone (G1m ∧ G3) | 59.6% |
| E4 | TREND *within* value-green names | 35.2% |
| E5 | VALUE *within* trend-passing names | 9.5% |

## Headline results — eligible, full window (2015-01 →)

Per-date-averaged, pass vs fail on the same date. "Tail" = share with
forward 12m total return < −25%; "trough" = share whose lowest daily
close in the next 12m sat > 35% below the signal price. Positive Δ =
the green side is safer.

| cell | tail pass | tail fail | Δtail12 (pp) | Δtrough (pp) | Δ mean excess-12m (pp) | Δ excess-36m (pp) |
|---|---|---|---|---|---|---|
| E1 ENGINE | 9.9% | 8.8% | **−1.07** | −1.50 | −1.01 | −3.76 |
| E2 VALUE | 10.9% | 8.0% | **−2.87** | **−5.26** | +0.62 | **−6.27** |
| E3 TREND | 7.0% | 11.2% | **+4.24** | **+6.44** | +0.14 | +4.46 |
| E4 TREND\|V+ | 9.8% | 12.7% | +2.92 | **+5.25** | −0.71 | +4.33 |
| E5 VALUE\|T+ | 9.9% | 7.0% | **−2.88** | **−4.23** | −1.24 | **−5.24** |

Read E2's row carefully: the green value dot marks names that went on
to hit the loss tail **more** often (10.9% vs 8.0%) and to sit deep
underwater **more** often (17.0% vs 11.7% trough rate), at roughly the
same average return. That is the classic shape of a value cohort —
similar mean, fatter left tail — and it is why the dot is framing, not
a safety signal. E5 shows the same thing *after* the trend gate has
passed: the value dot adds no protection and no return among
trend-confirmed names either.

## Regime breakdown (Δtail12, eligible)

| cell | pre-COVID | COVID | recent | same-sign |
|---|---|---|---|---|
| E1 | −4.80 | −0.85 | +3.04 | 2/3 |
| E2 | −4.24 | −4.17 | +0.80 | 2/3 |
| E3 | +3.38 | +4.60 | +4.93 | 3/3 |
| E4 | +0.11 | +5.36 | +3.42 | 3/3 |
| E5 | −6.44 | −2.83 | +1.22 | 2/3 |

The trend dot's protection is regime-stable. The value dot's adverse
selection is concentrated pre-2023; in the recent window it reads
≈ flat (+0.8 pp) with a mild positive return tilt (+2.3 pp excess-12m)
— the 2023-26 value-friendly stretch. Don't extrapolate one regime.

## Robustness (eligible, full window)

| cell | Δtail12 | CI by date | CI by symbol | null p95 | trimmed Δtail12 | trimmed Δex12 |
|---|---|---|---|---|---|---|
| E1 | −1.07 | [−2.78, 0.67] | [−3.69, 1.47] | 1.12 | −0.95 | −1.43 |
| E2 | −2.87 | [−4.13, −1.74] | [−5.16, −0.90] | 0.61 | −2.83 | +0.75 |
| E3 | +4.24 | [3.18, 5.33] | [3.01, 5.45] | 0.53 | +4.05 | −0.43 |
| E4 | +2.92 | [0.91, 5.05] | [−0.01, 5.78] | 1.57 | +3.07 | −1.43 |
| E5 | −2.88 | [−4.72, −1.11] | [−5.76, −0.33] | 1.02 | −2.68 | −1.39 |

- E3 sits at the 100th percentile of its shuffled null (8× the null
  p95) — the trend-gate result reproduces through the shipped
  composite exactly.
- E2 and E5 sit at the **0th** percentile of their nulls: the value
  dot's negative tail signature is itself statistically real, not
  noise. Its −6.3 pp excess-36m deficit survives trimming and the FDR
  screen.
- FDR across all 40 pre-registered cells: 18 survivors vs 2.0 expected
  (ratio 9.0 → **real-signal**) — the pipeline is detecting real
  structure; it just isn't the structure a compound "both green = buy"
  reading would need.

## The interaction nuance (E4) — the one cell worth watching

The feature's implicit design claim was "among cheap names, the trend
dot separates the disasters." Directionally it does: trough reduction
+5.25 pp beats its null decisively, and the tail cut is +5.4 pp in
COVID and +3.4 pp recent. But it **misses the pre-registered bar**:
full-window Δtail12 +2.92 pp < 3.0, and the trimmed excess-12m cost
(−1.43 pp) breaches the −1.0 pp return bar — driven by pre-COVID,
where trend separation inside the value cohort was absent (+0.11 pp).
Verdict: not supported. Context: on the **top quintile** (no verdict
by design) the same cell is the strongest thing in the whole run —
Δtail12 +5.20 pp, Δtrough +7.18 pp, 3/3 regimes — i.e. among
top-ranked value names, waiting for trend confirmation historically
helped most. That is consistent with the user's actual workflow
(trend-check the top-of-book names being touched), but it stays
context: the eligible-population rule is what was pre-registered.

## Portfolio view (eligible, EW panel legs; context, no verdicts)

| portfolio (full window) | avg names | ann. return | ann. vol | max DD | turnover/mo | SPY same legs |
|---|---|---|---|---|---|---|
| ungated eligible | 280 | 11.47% | 15.8% | −24.6% | 1.0% | 13.35% |
| VALUE green | 49 | 11.01% | 19.4% | −34.4% | 19.4% | 13.35% |
| TREND green | 166 | 11.38% | 13.7% | −19.8% | 17.7% | 13.35% |
| ENGINE (both green) | 16 | 12.31% | 15.9% | −19.8% | 45.0% | 11.57% |
| quad V+T− | 33 | 9.26% | 21.2% | −34.9% | 30.7% | 13.35% |
| quad V−T+ | 147 | 11.16% | 13.8% | −20.5% | 18.6% | 13.35% |
| quad V−T− | 80 | 8.79% | 18.4% | −26.5% | 32.3% | 13.35% |
| ENGINE + market light (cash 0% off) | 15 | 8.24% | 13.3% | −19.0% | 50.2% | 13.35% |

Three honest reads. (1) The value-dot basket is the *riskiest* way to
hold the universe: same return as holding everything, at −34% max
drawdown vs −25%. (2) The both-green quadrant has the best point
return of the four (12.31%/yr, +0.7 pp vs SPY on matched legs) — the
user's "cheap AND stopped falling" thesis is the best-performing
corner — but it averages **16 names at 45% monthly turnover** and had
3 empty months; that is a coin-flip-width estimate on an untradeable
rule, and the per-name statistics above show the same names carried
no tail advantage. (3) The falling-knife quadrant (V+T−, cheap and
still falling) is the disaster bucket: 9.3%/yr at −34.9% drawdown —
the quadrant the app's two-dot display is designed to make visible.

## Market light as an entry condition (context; don't)

Date-level split of 12m outcomes by the market light's state at the
signal date (SPY > 200-day SMA, shipped rule, ties off):

| cohort (full window) | risk-on dates | risk-off dates |
|---|---|---|
| all eligible — mean fwd12 | 11.1% (106 dates) | **18.9%** (25 dates) |
| all eligible — tail12 | 9.0% | 5.7% |
| ENGINE-pass — mean fwd12 | 11.0% (104) | 6.6% (16) |

Risk-off month-ends were, on average, the **best** buying months for
the eligible universe (2016, 2019, 2020, 2022 bottoms) — gating
*entries* on the market light would have skipped them, and the overlay
portfolio shows the cost (12.31% → 8.24%/yr with 0% cash). The light's
shipped role — an asset-allocation state for the index position — is a
different question this backtest does not test. As a per-name entry
timer, it is counterproductive; the V-recovery caveat generalizes.

## Current-day readout (2026-11-30 panel date; descriptive)

Of 350 eligible: both green 32 · value-green/trend-red 29 ·
value-red/trend-green 162 · both red 113 · any unknown 14. Market
light: risk-off. (App live counts on the 2026-12-16 snapshot: 65
value-green, 127 trend-pass of 293 Candidates — consistent universes.)

## Verdicts (pre-registered rule, eligible population, full window)

- **E1 ENGINE (both dots green) — NOT SUPPORTED.** Δtail12 −1.07 pp
  (bar: ≥ +3.0), Δex12 −1.01 pp (bar: ≥ −1.0), below its null p95. The
  compound signal inherits the value dot's adverse selection; the
  "rest" side is dominated by the big, safer value-red/trend-green
  cohort.
- **E2 VALUE dot — NOT SUPPORTED (and signed the other way).** Sixth
  consecutive measurement with no return edge (+0.62 pp excess-12m ≈
  0), and the first direct tail measurement: −2.87 pp Δtail12 /
  −5.26 pp Δtrough with both CIs excluding zero. The dot is a
  cheapness flag with a fatter left tail, exactly as the spec's
  "framing, not alpha" language says — now with numbers.
- **E3 TREND dot — SUPPORTED.** +4.24 pp Δtail12, 3/3 regimes, ~zero
  return cost, 8× its null p95, trim-robust. The shipped composite
  (G1m ∧ G3) behaves like its parent gates; second consecutive
  campaign this survives.
- **E4 TREND within VALUE-green — NOT SUPPORTED** (missed on the
  3.0 pp bar at +2.92 and the trimmed return bar at −1.43), with the
  honest footnote that its trough reduction (+5.25 pp) beats its null
  and the top-quintile version (+5.20 pp Δtail, 3/3 regimes) is the
  strongest cell in the run — directionally real, below the bar where
  it was pre-registered.
- **E5 VALUE within TREND-pass — NOT SUPPORTED.** −2.88 pp Δtail12,
  −1.24 pp Δex12: after the trend gate passes, the value dot adds
  risk, not safety or return.

## Caveats

- The value dot's anti-safety signature is regime-concentrated
  (pre-2023); in the recent window it reads flat-to-mildly-positive.
  Both directions are inside the same no-edge conclusion: do not
  re-weight, and do not flip the dot into a warning either.
- E1/E5's coverage (5.9% / 9.5%) breaches the 15% flag everywhere:
  both-green is a narrow corner of the universe by construction, so
  its per-date statistics rest on ~12–20 names and its portfolio on a
  16-name basket. The verdict is "not supported", not "disproven at
  scale".
- 12-month windows overlap across adjacent month-ends; the
  null-margin, not the bootstrap CI, is the load-bearing evidence
  (unchanged convention). Delisted forward returns are marked at the
  last cached print. The sidecar's EDGAR cache postdates the panel
  build by a day (PIT filing discipline makes this immaterial outside
  restatements).
- The market-light section conditions on 25-27 risk-off dates — small,
  autocorrelated, and dominated by three drawdown episodes. It is
  context, not a timing verdict.

## What this changes in the app: nothing — and that is the finding

The entry-signals feature shipped the dots as two *independent*
advisory answers ("is there upside under the cautious estimate?" /
"has it stopped falling?"), never as a compound buy light, and this
backtest is the evidence that presentation is right. The Trend dot is
a validated veto-shaped signal on names being touched; the Value dot
is an honest valuation statement whose green state carries *more*
historical tail risk, not less; their conjunction is not a strategy.
The one candidate for future work is the E4/topq pattern (trend
confirmation inside top-ranked value names) — directionally strong,
pre-registered bar missed; if it ever ships as copy, it ships as the
existing caveat ("the trend dot is a wait flag"), not as a rule.

---

*Script: `scripts/backtest-full-engine.ts` (pre-registration in
header; `--build-fv` builds the sidecar); signal mirrors:
`packages/ranking/src/backtest/engine-signals.ts` (10 unit tests);
full tables: `tmp/full-engine-report.md`; sidecar:
`tmp/full-engine-fv-sidecar.json`. Seeds fixed (mulberry32, seed 1);
1000-iteration nulls and bootstraps.*
