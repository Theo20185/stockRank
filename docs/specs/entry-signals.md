# Entry signals — per-stock Value + Trend at a glance

Status: **v1 implemented 2026-12-16**

Two display-only per-stock indicators, rendered as small dots/chips on
every surface that shows a name, in the style of the Market Regime
risk-on/risk-off dot:

1. **Value** — does the conservative fair-value tail (p25) sit above
   the current price? ("Is there upside even under the cautious
   estimate?")
2. **Trend** — does the stock pass the two standout trend gates from
   the 2026-12-16 trend-gate backtest? ("Has it stopped falling?")

They support the user's settled workflow — hold the index, use the
engine as a veto screen for names being touched (CSP entries,
adds). They do **not** place trades, bucket names, or feed the
ranking / fair-value / options logic in any way.

## Evidence base (and honest limits)

- **Trend**: `docs/backtest-trend-gate-2026-12-16.md`. Names failing
  simple absolute-trend checks hit the loss tail (< −25% over 12 m)
  roughly twice as often as passers, at ~zero average return cost;
  robust across 3 regimes, trimming, dual bootstrap, shuffled null;
  the 12-1 relative-momentum control correctly failed. The two
  standout gates are surfaced here: the 10-month SMA (G1m, Δtail
  +4.0 pp, the pre-registered primary) and within-25%-of-12-month-high
  (G3, Δtail +10.6 pp).
- **Value**: the p25 gate has **no return edge** — confirmed six
  times (2026-08-21 → 2026-12-17). `upsideToP25Pct` is framing, not
  alpha. The dot answers the user's question ("does the conservative
  estimate still show upside?") without implying prediction. The
  full-engine backtest (`docs/backtest-full-engine-2026-12-17.md`)
  measured its tail behavior directly for the first time: value-green
  names hit the −25%/12m tail ~2.9 pp **more** often (CIs exclude
  zero) — a cheapness flag with a fatter left tail, never a safety
  signal.
- **The dots are independent answers, not a compound buy light**: the
  full-engine backtest tested "enter when both dots are green"
  (PIT p25 sidecar + the same robustness battery) and it is **not
  supported** — Δtail12 −1.1 pp, ~6% coverage (~16 names), and the
  pair inherits the value dot's adverse selection. The trend dot
  re-confirmed SUPPORTED through the shipped composite (+4.2 pp,
  3/3 regimes). Never render or describe the pair as one signal.
- **Caveat carried into the UI copy**: the trend gate's cost
  concentrates in V-shaped recoveries (2019-22 failers beat passers
  by 2–3 pp at 12 m). The trend dot is a "wait" flag for timing an
  entry, never an auto-veto; the user decides.

## Rules

### Trend signal (frozen thresholds, from the backtest)

- **Above 10-month SMA** (`aboveSma10m`): the newest entry of
  `monthlyCloses` (which includes the in-progress month, so this is
  the Faber rule evaluated "as of today") is **≥** the simple mean of
  the last **10** entries, that newest entry included. Ties pass,
  matching the backtest gate. `null` when fewer than 10 entries
  (new listings; snapshots predating `monthlyCloses`).
- **Near 52-week high** (`nearHigh`): current price is within **25%**
  of `quote.yearHigh` — i.e. `pctOffHigh(price, yearHigh) ≤ 25`.
  Ties pass. `null` when `yearHigh ≤ 0` or `price ≤ 0` (degenerate
  inputs must not read as "at the high").
- **Combined state**: `pass` when both are true; `fail` when either
  is false; `null` otherwise (nothing false but something unknown).
  Strict AND — tooltips name the failing leg.

Documented deviations from the backtest implementation:

- `yearHigh` is Yahoo's intraday 52-week high; the backtest used the
  trailing 12-month **daily-close** high. Intraday high ≥ close high,
  so the live gate is marginally stricter — acceptable direction.
- The newest monthly close is the in-progress month's latest close,
  not a completed month-end. The backtest evaluated at month-ends;
  a live dashboard evaluates "as of today" (same convention as the
  Market Regime page's informational current-price distance).

### Value signal

- **upside** when `fairValue.upsideToP25Pct > 0` (conservative tail
  above price), **stretched** when `≤ 0`, **null** when the fair-value
  range is null (insufficient anchors).
- Zero is "stretched": at p25 exactly, the cautious estimate shows no
  upside.

## Signal function (pure, framework-free)

`computeStockTrend(input)` in `packages/core/src/stock-trend.ts`
(precedent: `market-regime.ts`). Constants beside it:
`STOCK_TREND_SMA_MONTHS = 10`, `STOCK_TREND_NEAR_HIGH_PCT = 25`.

```ts
export type StockTrendSignal = {
  state: "pass" | "fail" | null;
  aboveSma10m: boolean | null;
  nearHigh: boolean | null;
  /** Signed % of newest monthly close vs the 10-month SMA. */
  smaDistancePct: number | null;
  /** % below the 52-week high (0 = at the high). */
  pctOffYearHigh: number | null;
};

export function computeStockTrend(input: {
  monthlyCloses: MonthlyClose[] | undefined;
  price: number;
  yearHigh: number;
}): StockTrendSignal;
```

- `monthlyCloses` order is not trusted: sorted ascending by date;
  duplicate dates keep the later entry. Non-finite / non-positive
  closes are dropped before counting.
- The SMA compares the newest **monthly close** against the mean (the
  gate is self-contained on the monthly series); `price` is used only
  for the near-high leg. The two can differ intraday by design.

The value state is a render-time derivation from `row.fairValue`
(fair value attaches to rows after `rank()` in the web app), kept in
the `StockSignals` component.

## Pipeline

`rank()` (`packages/ranking/src/ranking.ts`) stamps
`row.trend = computeStockTrend({...})` on every row it builds —
eligible **and** ineligible — from the `CompanySnapshot` it already
holds (`monthlyCloses`, `quote.price`, `quote.yearHigh`). New
`RankedRow` field: `trend: StockTrendSignal`. Additive and
backwards-compatible: the web app re-runs `rank()` client-side from
`companies`, so the signal works on the already-committed snapshot
with **zero ingest changes and zero new API calls**. Field name
`trend` is distinct from the existing `fvTrend` (fair-value band
drift) on purpose.

## UI

One component, four surfaces. `StockSignals`
(`apps/web/src/components/StockSignals.tsx`): two 8-px dots — Value
then Trend — green (upside / pass), red (stretched / fail), gray
(null). State is never conveyed by color alone: each dot carries
visually-hidden text and a `title` tooltip with magnitudes, e.g.
"Value: +32% to conservative FV" / "Trend: below 10-mo avg · 31% off
52-wk high". CSS mirrors `.regime-dot` (new `.signal-dot` classes).

1. **Results table** (`RankedTable.tsx`): compact non-sortable
   "Signals" column (the sortable Upside column already carries the
   value magnitude).
2. **Stock detail** (`StockDetailScreen.tsx`): an "Entry check" strip
   near the header — two regime-style chips with full wording and
   magnitudes.
3. **Portfolio** (`PortfolioScreen.tsx`): trend dot beside position
   symbols via a symbol → signal lookup from the ranked rows.

A fourth surface — a `"downtrend"` chip in the options trade tables
(`TradeComparisonTable.tsx`, `OptionsPanel.tsx`, the CSP veto moment) —
was removed 2026-12-18 with the options layer (see the retirement
banner in `options.md`).

## Tests

- `packages/core/src/stock-trend.test.ts` — above/below/exactly-at
  SMA (tie passes), 9 closes → null, unsorted + duplicate dates,
  non-positive closes dropped, near-high tie passes, 25.01% off
  fails, degenerate yearHigh/price → null legs, combined-state
  matrix (pass/fail/null), distance signs.
- Ranking pipeline test — fixture company with `monthlyCloses` →
  `row.trend` stamped on eligible and ineligible rows; company
  without `monthlyCloses` → SMA leg null.
- `StockSignals.test.tsx` — both dots × three states, hidden text,
  tooltips, null fair value.
- Surface render tests — RankedTable column, StockDetail strip,
  Portfolio dot (the trade-table downtrend-chip tests left with the
  options layer, 2026-12-18).
- `e2e/entry-signals.spec.ts` — dots on Results, entry-check strip on
  a detail page, driven by the committed snapshot.

## Out of scope (v1)

Bucketing/weights/factor changes (the P2 lesson stands: defensive
rules never enter the composite), the 200-day daily-SMA variant
(needs a new ingest field; G1m is its statistical twin), historical
reconstruction of past signal states, alerts.
