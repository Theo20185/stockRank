# Top-N rank-band experiment — 2026-11-29

Question (user): holding only the top 10 / top 25 / top 50 names by
composite, which enter/exit ranks should the hysteresis band use for
each scheme?

Machinery: `simulateTopN` in `scripts/band-policy.ts` (rank-based
FTSE-90/111 state machine — buy at rank ≤ enter, sell only past exit;
tested in `band-policy.test.ts`) + `scripts/backtest-topn.ts`, which
reuses the two panels built by `backtest-band.ts` (73 live refresh
dates Apr→Nov 2026; 144 PIT month-ends 2014-11→2026-10, production
ranker, delisted recovered). Grid per scheme: enter ∈ {N, 0.9N, 0.8N}
× exit ∈ {N, 1.1N, 1.2N, 1.35N, 1.5N, 2N}, all chosen before results.
Selection rule pre-registered in the script header: over the PIT full
window, feasible = avg held ∈ [0.8N, 1.3N] and EW ≥ line-N − 0.75 pp;
recommended = fewest trades/yr among feasible.

Full tables: `tmp/band-topn-report-{live,pit}.md`
(`npx tsx scripts/backtest-topn.ts --live|--pit`).

## Finding 0 (the elephant) — top-N concentration has UNDERPERFORMED
holding the whole eligible set, badly in the current regime

PIT EW annualized, memoryless line-N vs hold-all-eligible:

| window | top-10 | top-25 | top-50 | hold-all | SPY |
|---|---|---|---|---|---|
| pre-COVID 2015-18 | 10.23% | 6.87% | 7.11% | 9.31% | 9.69% |
| COVID 2019-22 | 19.42% | 18.07% | 15.84% | 14.07% | 12.64% |
| recent 2023-26 | **6.32%** | **9.94%** | **7.22%** | **21.61%** | — |
| full 11.75y | 11.98% | 11.56% | 10.04% | 14.75% | — |

Concentrating in the composite's top ranks lagged the broad eligible
cohort by ~3–5 pp/yr over the full window, driven by a catastrophic
2023-26 (top-10 trailed hold-all by ~15 pp/yr). COVID is the one
regime where the top ranks led. This sharpens Phase 4's "top decile ≈
SPY": the composite's fine ordering at the TOP carries no robust
alpha either, and value-deep's deepest-value top names tilt directly
away from what has led the market since 2023. The edge remains
tail-avoidance. A top-N basket is also concentration in leaderboard
artifacts: the live top-10 today holds FISV at 10% (known
sparse-record composite) plus NEM (user's sentiment veto) and DECK.

## Finding 1 — rank churn is zero-sum, so single-line top-N rules are
whipsaw machines; bands cut 40-85%

Every rank crossing trades TWO names (the faller and the riser swap
slots), so a memoryless top-N line churns far worse than the
percentile tail cut. Live (weekly cadence): line top-10 = 252
trades/yr on a 10-name basket (the whole portfolio whipsaws ~12×/yr,
84 rebuys/yr); line top-25 = 460/yr; line top-50 = 475/yr. PIT
(monthly): 48 / 98 / 150 trades/yr, of which a third are rebuys of
names just sold.

Bands at monthly cadence cut 40-60% (9/20: 28.9 vs 48.5; 20/50: 44.9
vs 98; 40/100: 61.7 vs 149.6); at weekly cadence 55-85% (9/20: 91 vs
252; 20/50: 89 vs 460; 40/100: 81 vs 475). Return cost within the
pre-registered tolerance everywhere (full-window ΔEW −0.44 / −0.27 /
+0.49 pp vs line) — though at N=10 the per-regime spread is ±4 pp
(single-name noise), so "hysteresis is free" is only noise-level
verifiable there.

## Finding 2 — recommended ranks (pre-registered rule)

| scheme | recommended | PIT trades/yr (line) | live trades/yr (line) | avg held | avg rank |
|---|---|---|---|---|---|
| top-10 | **enter 9 / exit 20** | 28.9 (48.5) | 90.9 (252.5) | 12.3 | 7.3 |
| top-25 | **enter 20 / exit 50** | 44.9 (98.0) | 89.2 (459.5) | 29.7 | 17.3 |
| top-50 | **enter 40 / exit 100** | 61.7 (149.6) | 80.8 (474.7) | 60.0 | 34.1 |

Shape: enter ≈ 0.8-0.9×N, exit ≈ 2×N. All three picks are the widest
cells in their grid — within the tested range, wider kept winning on
churn without a return penalty, i.e. the composite's rank noise is so
large relative to its signal that the band cannot (within this grid)
be too wide. FTSE-proportioned bands (enter 0.9N, exit 1.1N — e.g.
9/11, 23/28, 45/55) are NOT wide enough here: 9/11 still trades
146/yr live. Composite ranks are far noisier than the market-cap
ranks FTSE bands; the gap must scale with the signal's noise.

Tighter-tracking alternatives (if ~2× the churn is acceptable to stay
closer to the true top N): top-10 → 10/15; top-25 → 20/30 (−40%
churn, ΔEW +0.61 pp, positive in all three regimes — the user's
original 20/30, reincarnated as ranks); top-50 → 45/68 or 50/60.

Note the drift cost of wide bands: "top-10 at 9/20" actually holds
~12 names at average rank ~7, i.e. a top-12-ish basket; "top-50 at
40/100" holds ~60 names at average rank ~34. The band trades churn
against fidelity to the literal top N.

Caveats: the pre-registered rule optimizes churn subject to a return
floor, and all three winners sit on the grid edge — the true optimum
may be wider still (untested). N=10 return metrics are 10-name noise;
regime deltas there swing ±4 pp. Live returns are price-only
anecdotes over 0.59y (churn is the live signal). PIT cap-weights use
current share counts. Panels, eligibility, and leg semantics are
identical to `backtest-band-2026-11-29.md`.

## Verdict

The ranks question has a clean answer (9/20, 20/50, 40/100 — or
0.8-0.9N / 2N as the rule of thumb), but the data argues against
building any of these baskets: every top-N scheme trailed simply
holding all ~350 eligible names, by a wide margin in the current
regime, while trading more (even banded top-50 ≈ 62 trades/yr vs the
broad band-5-15's 36). Concentration adds churn, artifact exposure
(FISV at 10%), and regime risk, and the model's validated edge —
tail-avoidance — is exactly the part it throws away.
