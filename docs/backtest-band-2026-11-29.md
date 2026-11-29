# Exclusion-band (hysteresis) experiment — 2026-11-29

Question (user, 2026-11-29): for the basket's composite-tail exclusion,
what do different cut depths and entry/exit gaps do to churn and
returns? Tested the user's "buy above 30% / sell through 20%" quartile
band, the 8/12 decile band, and a grid of other depths and gaps.

Machinery: `scripts/band-policy.ts` (state machine, tested in
`band-policy.test.ts`) + `scripts/backtest-band.ts` (two modes).
A policy `band-X-Y` sells a held name when it falls into the bottom
X% of the eligible cohort and buys back only when it rises out of the
bottom Y%; `line-X` (X = Y) is the memoryless rule — `line-10` is the
production Avoid cut. Eligibility is the production definition
(§4 floor + model-incompatible industries removed first, exactly as
`rank()` + `classifyRow` do); the experiment varies only the
composite-tail line among floor survivors. Weights: current default
(value-deep). Cutoff/tie semantics mirror `bucketRows`.

Two panels:

- **live** — all 73 distinct refresh snapshots (2026-04-21 → 11-24)
  from git history, re-ranked with the current engine (so code-version
  drift doesn't read as churn), at the real weekly-ish cadence.
  Validation anchor: reproduces the production Nov-24 event exactly
  (AAPL 32.16 / AVGO 32.78 / HD 32.45 sold; JNJ 32.91 re-entered).
- **pit** — 144 month-end panels 2014-11 → 2026-10: PIT membership
  (changes ledger) + 134/360 delisted recovered (37%, matches Phase
  2D.1), EDGAR-synthesized snapshots, production ranker, adjclose
  total-return forward months.

Full tables: `tmp/band-report-live.md`, `tmp/band-report-pit.md`
(regenerate with `npx tsx scripts/backtest-band.ts --live|--pit`).

## Finding 1 — hysteresis is free: ~2–3× less churn, no return cost

Matched band-vs-line pairs, PIT full window (2015-01 → 2026-10,
monthly decisions, ~350-name eligible cohort):

| pair | trades/yr | Δ trades | ΔEW ann. vs line | ΔCW ann. vs line |
|---|---|---|---|---|
| band-8-12 vs line-10 | 61 vs 99 | −39% | +0.08 pp | +0.15 pp |
| band-5-15 vs line-10 | 36 vs 99 | −63% | +0.18 pp | **+3.18 pp** |
| band-12-18 vs line-15 | 76 vs 137 | −44% | −0.06 pp | +0.22 pp |
| band-16-24 vs line-20 | 96 vs 172 | −44% | +0.15 pp | +0.20 pp |
| band-20-30 vs line-25 | 103 vs 193 | −47% | −0.06 pp | −0.64 pp |
| band-22-28 vs line-25 | 127 vs 193 | −34% | +0.02 pp | −0.29 pp |
| band-15-35 vs line-25 | 72 vs 193 | −63% | +0.03 pp | +0.05 pp |

Per-regime EW deltas of band vs matched line are bounded by ±0.43 pp
in every window (pre-COVID / COVID / recent) with a slight positive
tilt — the band's slower reactions never cost measurable return. The
wider the gap, the bigger the churn cut.

Live-mode (weekly cadence) churn is far worse for single lines and
cuts harder: line-10 581 trades/yr with 241 rebuys/yr; band-8-12
253/79; band-5-15 141/25. Under line-10, 143 sell→rebuy round trips
in 7 months with **median 7 days out; 66% reversed within 14 days** —
coin-flip trades (and a wash-sale factory for any loss sells in a
taxable account). On the 2026-11-24 mega-cap event line-10 traded 8
names; band-8-12 traded 2 (AAPL/AVGO/HD all simply stayed held, in
band). Excluded-cap share under line-10 lurched 8.5% → 21.2% in two
refreshes; band-16-24 held 31–33% steady.

Even at monthly PIT cadence, 46% of line-10's trades are rebuys of
previously-sold names. Decision cadence itself is a hysteresis knob:
monthly decisions alone halve weekly churn.

## Finding 2 — depth doesn't pay: the eligible-cohort tail cut has no
robust return edge at ANY depth

EW annualized delta vs hold-all-eligible, by window:

| window | line-10 | line-25 | band-8-12 | band-20-30 |
|---|---|---|---|---|
| pre-COVID 2015-18 | −0.80 | −0.69 | −0.71 | −0.75 |
| COVID 2019-22 | −0.16 | −0.18 | +0.03 | −0.09 |
| recent 2023-26 | +4.66 | +4.69 | +4.61 | +4.47 |
| full 11.75y | +1.04 | +1.08 | +1.12 | +1.02 |

All depths move together: the cut HURT slightly pre-COVID (the
composite's bottom tail = expensive names, and expensive won
2015-2018 — excluded-set EW 16.5%/yr vs kept 8.5%), washed in COVID,
and helped strongly in the recent regime (excluded-set 3–7%/yr vs
kept 26%). Regime-flipping sign = no reliable alpha from the line's
depth, consistent with the 2026-10-28 revalidation (absolute
value-deep edge ≈ 0) and the FV no-edge series.

Reconciliation with Phase 4A ("bottom decile −16 to −25 pp"): that
measurement took deciles over ALL scoreable names — floor-fails
included. This panel applies the §4 floor FIRST (production
behavior), so its decile acts on floor survivors, where the toxic
tail is already gone. Both are true: the tail edge lives in the
floor + the full-universe bottom, not in fine distinctions among
floor survivors. Floors exclude, the composite orders — confirmed
again from a new angle.

Depth DOES cost cap-weighted implementation: deep cuts excluded
34–52% of eligible cap pre-COVID and dragged CW returns −7 to −9
pp/yr in that window (full-period CW deltas −2.3 to −3.4 pp for most
policies). band-5-15 is the exception: CW delta 0.00 pp full-period
with the lowest churn of the grid — its 5% exit only ejects genuine
collapses, so it rarely sells a mega-cap on noise.

## Design verdict

- Hysteresis adopted into any basket design: it buys a 2–3× churn
  reduction (10× fewer whipsaw rebuys at weekly cadence) for zero
  measured return cost. Width matters more than placement; gaps of
  ≥6 points (5-15, 15-35) give the deepest cuts.
- Choose depth for conviction/stability, not return: nothing in the
  grid says 25% beats 10%. The user's 20-30 band is fine on churn but
  excludes ~40% of cap full-period (~51% pre-COVID) — hard to call
  "S&P minus the left tail"; it is a concentrated anti-tail tilt, and
  its CW history is the grid's worst. 8-12 preserves the current
  10%-depth posture; 5-15 is the all-round standout (fewest trades,
  no CW drag, EW tied-best, "slow to condemn, slow to forgive").
- DIS 2021-11-30 is the genuine-rot control: every policy, band or
  line, sold it the same month. Bands only delay re-entry.

Caveats: live span is 7 months (returns there are anecdote; churn is
the signal). Live returns are price-only (no dividends) — fine for
cross-policy comparison. PIT cap-weights use current share counts
(buyback drift). PIT prices are month-boundary bars (momentum weight
is 0, so composite ordering is unaffected). The 8-12 / 5-15 / 12-18 /
16-24 / 22-28 / 15-35 variants were chosen by me, 20-30 by the user,
before results were seen; no post-hoc additions.
