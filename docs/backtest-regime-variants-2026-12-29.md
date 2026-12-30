# Market-regime variant backtest — stricter entries for the SPXL/BIL sleeve (2026-12-29)

**Question.** The shipped market-regime rule (risk-on iff ^GSPC's last
completed close > its 200-day SMA, acted next trading day) flipped
risk-on on the 2026-12-24 close by +0.54% and was retested two sessions
later — a textbook whipsaw setup. Should the entry be stricter than the
plain cross?

**Script.** `scripts/backtest-regime-variants.ts` (pre-registration in
its header, fixed before any results were computed); pure engine +
unit tests in `scripts/regime-variants.ts` / `.test.ts`. Research only:
the shipped rule, page, and artifact are untouched.

## Design (abridged — the script header is the registration of record)

- **Signal**: 200d SMA of ^GSPC closes (price index, the shipped
  basis), full daily history; windows slice afterward so state carries
  across window boundaries.
- **P&L**: ^SP500TR daily total returns, 1988-01 → 2026-12-28
  (≈ 9,819 master bars from 1988-01-05). Off leg: ^IRX forward-filled,
  minus 14 bps ER. Leveraged leg: daily reset,
  `3·tr − 2·(rf + spread)/252 − 0.91%/252`, 5 bps per switch. Taxes
  out of scope (IRA framing).
- **Instrument validation (gate, passed)**: synthetic 3× vs real SPXL
  adjusted returns over 2008-11 → 2026-12: borrow spread calibrated
  once on the grid {0,25,50,75,100 bps} → **75 bps**, annualized gap
  **−0.03 pp/yr**, daily corr **0.9968** (thresholds: |gap| ≤ 1 pp,
  corr ≥ 0.99). No variant results would have been read off a model
  that failed this gate.
- **Execution**: decisions at lag 1 (position for bar t = signal at
  close t−1); lag 2 as robustness. The user's real "act next morning"
  fill sits between the two.
- **Variants** (same MA; strict exits unless noted): V0 plain cross
  (shipped); E05/E10/E20 entry band +0.5/1/2% with plain-cross exit;
  S05/S10 symmetric band ±0.5/±1%; C2/C5 2/5-day entry confirmation;
  ME month-end evaluation (Faber); SL 20-bar rising-MA entry filter.
  Benchmarks (context only): 3×BH, 1×BH, BIL.
- **Decision windows**: FULL (1988-10 →), H1 1989–2007, H2 2008–2026.
  2015+ reported as context.
- **PASS rule** (all of FULL, H1, H2, vs V0): flips/yr ≤ 0.75×V0;
  CAGR ≥ V0 − 0.25 pp; maxDD ≤ V0 + 1 pp. Passers must repeat all
  three at lag 2 to be ROBUST. Return deltas read as noise unless
  > ±1 pp/yr with consistent sign across H1 and H2.

## Results

### Pass table (lag 1, decisional)

| Variant | Verdict | Where it fails |
|---|---|---|
| E05 entry band +0.5% | fail | flips (FULL, H2 — doesn't cut 25%) |
| E10 entry band +1% | fail | maxDD (H2: 53.6% vs V0 50.0%+1) |
| E20 entry band +2% | fail | CAGR+DD (FULL, H1), DD (H2) |
| **S05 sym band ±0.5%** | **PASS** | — |
| S10 sym band ±1% | fail | maxDD (H2: 55.0%) |
| C2 2-day confirm | fail | DD (FULL), CAGR+DD (H1) |
| C5 5-day confirm | fail | CAGR+DD (FULL, H1) |
| ME month-end | fail | maxDD (H2: 64.3% — rode Feb–Mar 2020 down) |
| SL MA slope 20d | fail | flips (FULL), flips+CAGR (H1), DD (H2) |

**Lag 2 (robustness): S05 again the sole PASS** — every other variant
fails at least one criterion in at least one window. S05 is therefore
the only ROBUST passer; the preference tie-break (fewest parameters,
lowest FULL maxDD) is moot.

### S05 (±0.5% symmetric band) vs V0 (shipped plain cross)

| | CAGR | maxDD | flips/yr | short round trips |
|---|---|---|---|---|
| FULL lag1 | 16.20% vs 14.81% | **61.7% vs 69.4%** | 4.0 vs 6.7 | 39 vs 88 |
| H1 lag1 | 15.08% vs 14.23% | 61.7% vs 69.4% | 4.1 vs 7.4 | 19 vs 49 |
| H2 lag1 | 18.71% vs 17.13% | 47.5% vs 50.0% | 3.8 vs 5.8 | 20 vs 37 |
| FULL lag2 | 16.80% vs 16.70% | 55.4% vs 61.6% | 4.0 vs 6.7 | 39 vs 88 |
| H1 lag2 | 16.21% vs 15.83% | 55.4% vs 61.6% | 4.1 vs 7.4 | 19 vs 49 |
| H2 lag2 | 18.39% vs 18.34% | 46.5% vs 55.7% | 3.8 vs 5.8 | 20 vs 37 |

Per the pre-registered noise rule the CAGR edge is **not** claimable
(lag-2 deltas: +0.38/+0.05 pp in H1/H2). The supported claims are
structural: **flips −40%** (mechanical for a band) and **maxDD better
in all six window×lag cells by 2.5–9.2 pp** — consistent sign
everywhere, which a single lucky episode would not produce.

### Benchmarks (FULL, lag 1)

| | CAGR | maxDD | vol |
|---|---|---|---|
| V0 | 14.81% | 69.4% | 34.4% |
| 3× buy-and-hold | 15.14% | **98.2%** | 53.6% |
| 1× buy-and-hold | 11.21% | 55.3% | 17.9% |
| BIL | 2.87% | 0.5% | 0.1% |

The rule's value is what it was framed to be (Gayed): roughly
3×BH-level CAGR at a survivable drawdown. No variant changes that
story; they differ in how much whipsaw they pay for it.

## Interpretation

1. **The literal answer to the question is no** — every *pure*
   stricter-entry variant (entry bands with strict exits,
   confirmations, slope filter, month-end) failed. Stricter entry
   alone delays re-entry after real bottoms (CAGR failures in H1) or
   does nothing about the actual whipsaw source.
2. **The whipsaw lives at the exit, not the entry.** The sole passer
   widens *both* sides modestly: enter above MA+0.5%, exit only below
   MA−0.5%. Tolerating shallow dips below the MA (like 2026-12-29's)
   is what kills short round trips (88 → 39) — exactly the episodes
   where a 3× vehicle bleeds to volatility drag plus switch costs.
3. **Month-end evaluation is the cautionary tale**: highest FULL CAGR
   in the grid (18.69%) and the single worst H2 drawdown (64.3%),
   because a 3× sleeve cannot wait weeks to exit a fast crash
   (Feb–Mar 2020). Slow exits and leverage do not mix.
4. **Path luck is huge**: V0's FULL CAGR moves 14.81% → 16.70% between
   lag 1 and lag 2 — one execution day ≈ 2× final wealth over 38
   years. This is why the pass rule demanded window × lag consistency
   and why CAGR levels here should never be quoted as expectations.

## Limitations

- Single-series timing backtest: no cross-sectional null is possible;
  H1/H2 split + lag robustness are the only overfitting guards. Nine
  variants were tried; one passed — the DD sign-consistency across all
  six cells is the evidence that this isn't the multiple-comparisons
  winner's curse, but it remains one historical path.
- Synthetic 3× assumes modern ETF mechanics back to 1988 (SPXL exists
  from 2008-11; the model matched it to −0.03 pp/yr there).
- ^IRX (13-week discount rate) proxies both financing and the off-leg
  yield; BIL's real-world tracking is a few bps different.
- maxDD is an order statistic of one path; the 2.5–9.2 pp improvements
  are consistent in sign but their magnitudes are episode-driven.

## Status for 2026-12-29 (after the 12-28 close: 7,418.97, MA 7,395.06, +0.32%)

V0/E05/S05/C2/ME/SL say risk-on; E10/E20/S10/C5 say risk-off. Under
S05 the exit level is **7,358.09** (MA×0.995) — Monday's shallow
dip-below-MA days would not flip it; under the shipped V0 any close
≤ MA flips.

## Decision

Per the pre-registered protocol, **S05 (±0.5% symmetric band) is
adoption-eligible**: the only variant to pass all three decision
windows at both execution lags, cutting flips ~40% and improving max
drawdown everywhere, with no measurable return cost. Whether to change
the shipped rule (a small state-machine change in
`packages/core/src/market-regime.ts` + page copy + spec) is a product
decision, not made by this backtest. The shipped plain cross remains a
valid, simpler rule; its cost vs S05 is ~2.7 extra flips/yr and deeper
drawdowns in this sample.

**Epilogue (same day): ADOPTED.** The user shipped S05 as the live
rule (spec v2 in `docs/specs/market-regime.md`): `computeMarketRegime`
replays the band state machine seeded Risk Off, and the Market page
shows the exact next-close flip levels (`entryClose` / `exitClose`).
On the 2026-12-28 artifact: risk-on, exit below 7,361.72, re-entry
above 7,436.08.

## Addendum (same day, evening) — "just hold SPXL" vs the shipped rule

Question: is unconditional 3× buy-and-hold better than the regime rule
at all? Same instrument model and data lineage; decision facts stated
before running: CAGR/terminal, maxDD + time under water, rolling
10-year win rate + worst decade, bear episodes. (Scratch probe
`tmp/backtest-hold-vs-regime.ts`; results recorded here.)

Total return, 1988 → 2026-12-29:

| | CAGR | maxDD | underwater | terminal | worst day |
|---|---|---|---|---|---|
| band, lag 1 | 16.2% | 61.7% | 7.8y | 345× | −20.6% |
| band, lag 2 | 16.8% | 55.4% | 6.5y | 421× | −20.6% |
| 3× buy & hold | 15.1% | **98.2%** | **18.5y** | 241× | −36.0% |
| 1× buy & hold | 11.2% | 55.3% | 6.1y | 63× | −12.0% |

Rolling 10-year windows (348, 21-bar step): the band wins **57%**;
CAGR gap median **+7–8 pp/yr**, p5 **−14 pp** (calm decades — the
2010s type), p95 **+23–26 pp** (bear decades). Worst decade: band
−1.7…−4.7%/yr vs B&H **−29.9%/yr** (≈ −97% over the decade).

Episode drawdowns (band vs 3× B&H): dot-com 40–47% vs 92%; GFC 24–25%
vs 96%; COVID 34–45% vs 77%; 2022 33% vs 64%; 2025 V-dip 26–29% vs
49%. B&H's 98.2% full-sample maxDD is the 2000→2009 double (two >92%
wipeouts inside one 2000→2018 underwater stretch).

Price-only 1960 extension (texture only — it excludes dividends, which
biases levels pro-strategy; its CAGR/terminal figures are NOT
meaningful): every pre-1988 bear repeats the pattern (1962: 19% vs
66%; 1973-74: 32–37% vs 91%; 1987: 44–78% vs 81%). On 1987-10-19
(−20.5% in one session, −61.5% at 3×) the signal had already exited at
the prior close: lag-1 execution was OUT, lag-2 was still IN and took
the whole day. With a 3× vehicle, acting the morning after a signal
rather than a day later is itself a material risk control.

**Verdict:** on 39 years of total-return data the rule's CAGR is
comparable-to-slightly-better than 3× B&H (read the gap as noise), but
the risk sides are not comparable: B&H's 98% drawdown and 18.5 years
under water are disqualifying for real money, while the rule holds
every major bear to 24–47%. The regime rule is what makes a 3× sleeve
survivable; unconditional 3× buy-and-hold is not a serious long-term
alternative. Caveats: one historical path, synthetic pre-2008
(validated −0.03 pp/yr vs real SPXL), taxes out of scope, and the
sample still contains no 1929-scale event — which would be far worse
for B&H than anything shown here.

*Mechanics research, not investment advice.*
