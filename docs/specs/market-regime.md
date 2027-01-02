# Market Regime — 200-day moving-average trend signal

Status: **v1 implemented 2026-12-14 · v2 (±0.5% hysteresis band)
2026-12-29 · safe-harbor table 2027-01-02**, adopting the sole robust
passer of the pre-registered variant backtest
(`docs/backtest-regime-variants-2026-12-29.md`): vs the plain cross it
cut flips ~40% and improved max drawdown in every window ×
execution-lag cell, at no measurable return cost.

A display-only risk-on / risk-off indicator for the S&P 500, shown on
its own page in the web app. It does not place trades, send alerts, or
feed the ranking / fair-value logic.

## Rule (v2 — symmetric ±0.5% band with hysteresis)

- The signal is a **state machine** over the **completed** daily
  closes of `^GSPC`, evaluated against the simple mean of the last
  **200** completed closes (a window ending with each evaluated
  close):
  - flips **Risk On** when a close is **strictly above** average ×
    **1.005**;
  - flips **Risk Off** when a close is **strictly below** average ×
    **0.995**;
  - **holds its previous state** while the close sits inside the band
    (ties at either edge hold).
- The replay starts at the first close with a full 200-bar window and
  is **seeded Risk Off** (conservative). The artifact carries 300
  completed closes, so ~100 evaluated bars precede today's state; a
  real series settles the seed at its first band crossing.
- Interpretation shown to the user: Risk On → hold SPXL (3× daily
  S&P 500); Risk Off → hold BIL or another near-risk-free position
  (T-bills, money market). A state change is acted on the next
  trading day. Informational only; not investment advice.
- With fewer than 200 completed closes the signal is
  **insufficient-data** and the page says so plainly instead of
  showing a state.
- The intraday/current price never sets the state. Its distance from
  the average is displayed, labeled informational.

## Signal function (pure, framework-free)

`computeMarketRegime(closes)` in `packages/core/src/market-regime.ts`
(core is the package shared by both the ingest CLI and the browser,
precedent: `portfolio.ts`). Constants live beside it:
`MARKET_REGIME_INDEX_SYMBOL = "^GSPC"`, `MARKET_REGIME_LOOKBACK =
200`, `MARKET_REGIME_BAND = 0.005`,
`MARKET_REGIME_RISK_ON_INSTRUMENT = "SPXL"`,
`MARKET_REGIME_RISK_OFF_INSTRUMENT = "BIL"`.

- Input: `Array<{ date: "YYYY-MM-DD", close: number, complete?:
  boolean }>`. Order not trusted: the function sorts ascending by
  date and, on duplicate dates, keeps the later entry. Calendar gaps
  (weekends, holidays) are expected and ignored.
- Bars flagged `complete: false` (a partial current-day bar) and
  non-finite / non-positive closes are excluded before anything else.
- Output: `{ state: "insufficient-data", completedCloses, required }`
  or `{ state: "risk-on" | "risk-off", lastClose, lastCloseDate,
  movingAverage, distancePct, entryClose, exitClose }` where
  `distancePct` is the signed percentage of `lastClose` vs the
  average, and `entryClose` / `exitClose` are the **exact flip levels
  for the next completed close** — they solve the band condition with
  the incoming close itself inside the moving window: with
  `S = sum of the latest LOOKBACK−1 completed closes`,
  `b = MARKET_REGIME_BAND`, and `L = MARKET_REGIME_LOOKBACK`:
  `entryClose = (1+b)·S / (L − (1+b))` (a next close strictly above
  flips/keeps Risk On) and `exitClose = (1−b)·S / (L − (1−b))` (a next
  close strictly below flips/keeps Risk Off). `pctDistance(value,
  base)` is exported for the informational current-price figure.

## Data path: ingest-generated sidecar (not live fetch)

The app is a static SPA on GitHub Pages; browser calls to Yahoo are
CORS-blocked and there is no live-fetch path anywhere in the app —
every page reads committed JSON under `public/data/`. The regime data
follows the existing sidecar pattern (`fv-trend.json`):

- `packages/data/src/market-regime/` — `mapper.ts` (Yahoo chart →
  artifact), `fetch-core.ts` (fetch + write), `fetch-cli.ts`
  (standalone CLI, `npm run market-regime`).
- Fetch: `yahoo-finance2` `chart("^GSPC", interval "1d")` over ~500
  calendar days (≈ 345 trading days ≥ the ~300 target), wrapped in
  `retryYahoo`. The artifact keeps the most recent 300 completed
  closes.
- `scripts/refresh.ts` runs the CLI as a best-effort step (like the
  drift check): a Yahoo failure logs a warning and leaves the
  previous committed artifact in place rather than killing the
  refresh. Staleness is visible on the page via `retrievedAt`.

### Freshness & caching — `public/data/manifest.json`

GitHub Pages serves every file with `Cache-Control: max-age=600`, so
after a refresh+deploy a plain reload could keep showing the previous
deploy's artifacts for up to ~10 minutes (bitten 2026-12-22). The
loaders defeat this with a two-tier cache-bust
(`apps/web/src/snapshot/cache-bust.ts`):

- `scripts/write-manifest.ts` — a refresh stage that runs AFTER every
  artifact writer (ingest, fv-trend, market-regime) — stamps
  `public/data/manifest.json`:
  `{ "schemaVersion": 1, "version": "<ms epoch>", "generatedAt": ISO }`.
- The app fetches the manifest with a per-load `?v=<Date.now()>`
  buster — always fresh, a few hundred bytes
  (`apps/web/src/snapshot/manifest-loader.ts`).
- snapshot-latest / fv-trend / market-regime are fetched with
  `?v=<manifest.version>` — the URL changes only when a new deploy
  lands, so between refreshes the browser cache serves the ~2 MB
  (gzipped) of artifacts with zero transfer.
- Manifest missing or unreadable → loaders fall back to per-load
  busting (always fresh, never cached) — the dev-server path and any
  deploy that predates the manifest.

### Artifact — `public/data/market-regime.json`

```jsonc
{
  "schemaVersion": 1,
  "symbol": "^GSPC",
  "retrievedAt": "2026-12-14T15:21:07.000Z", // fetch wall-clock (UTC ISO)
  "currentPrice": 6873.21,                    // meta.regularMarketPrice
  "currentPriceTime": "2026-12-14T15:20:58.000Z", // meta.regularMarketTime
  "closes": [ { "date": "2026-12-12", "close": 6861.03 }, ... ]
  // last entry may carry "complete": false (in-progress session bar)
}
```

### Partial current-day bar

Yahoo's daily series includes the in-progress session as a trailing
bar. The mapper marks that bar `complete: false` (and the signal
function excludes it) using only chart metadata, no timezone library:

- Calendar days are computed in exchange-local time via
  `meta.gmtoffset`.
- The last bar is **partial** iff its exchange-local day equals
  `meta.regularMarketTime`'s day AND the session cannot be proven
  closed. Closure is proven two ways, both from
  `meta.currentTradingPeriod.regular.end`:
  - `regular.end` falls on the **bar's own** exchange day and
    `regularMarketTime ≥ regular.end` (the mid-session / just-after-
    close case), or
  - `regular.end` falls on a **later** exchange day than the bar —
    Yahoo rolls `currentTradingPeriod` forward to the next session
    once a day ends, so a premarket or weekend fetch advertises a
    session the trailing bar does not belong to, which itself proves
    that bar's session is over. (2026-12-29 incident: the first
    premarket refresh compared Monday's last trade against *Tuesday's*
    session end, demoted Monday's close to partial, and the page fell
    back to the prior Thursday.)
- If `regular.end` is missing — or falls on an **earlier** day than
  the bar (stale metadata proves nothing) — while the days match, the
  bar is conservatively marked partial; the signal then rests on the
  prior completed close, which is always safe.

## Page — `#/regime`

"Market" tab in the sections nav (the Results / Portfolio screens
each add the button; the regime screen renders the same nav — the Plan
screen did too until the options layer was removed 2026-12-18).
`MarketRegimeScreen` is pure render; `App.tsx` loads the artifact via
`market-regime-loader.ts` (null on any failure → the page shows a
"data not available" message, mirroring the fv-trend loader).

Shows: current price + retrieved time; last close + date; 200-day
average; **Enter above** and **Exit below** levels (`entryClose` /
`exitClose` — the exact next-completed-close flip prices, labeled as
such); a **Risk On / Risk Off chip** (green `--positive` / red
`--negative`, text label always present — state never conveyed by
color alone); last-close distance from the average (signed %); the
same figure for the current price labeled informational; the
SPXL/BIL explanation with the band rule in one sentence (±0.5%
around the average, state holds inside the band, acted next trading
day); and a not-investment-advice note. Insufficient data → plain
sentence with the counts.

Staleness: with this data path the "current" price is as of the last
refresh (typically the premarket-guarded daily run), which the page
makes visible by printing `retrievedAt` / `currentPriceTime`.

## Safe-harbor table (2027-01-02)

Below the stat tiles the page lists the near-risk-free funds the user
trusts for the Risk-Off leg — the concrete menu behind the rule's
"BIL or another near-risk-free position" sentence.

- The fund list is a core constant, `SAFE_HARBOR_FUNDS`
  (`packages/core/src/safe-harbors.ts`): **BIL, BOXX, SGOV, CLIP,
  USFR, TFLO** — Treasury-bill ETFs, floating-rate Treasury ETFs, and
  the box-spread price-accruer. Each entry carries `symbol`, `name`,
  and a one-line `note` (what it is, how it pays). Credit-risk cash
  funds (JPST/ICSH/FLOT) are deliberately excluded: the harbor is
  Treasury-backed by design.
- **Yield** is the trailing ~3-month **realized total return,
  annualized**, computed from **adjusted** daily closes
  (`computeTrailingYieldPct`): net of each fund's expense ratio, and
  identical in meaning for monthly distributors and for BOXX's price
  accrual, because adjusted closes fold distributions back in. SEC
  7-/30-day yields are not available from the chart API; realized
  trailing yield is honest, self-updating, and labeled so it is never
  mistaken for an SEC yield quote. Window: the last
  `SAFE_HARBOR_YIELD_BARS = 63` trading bars when available, any
  shorter span down to `SAFE_HARBOR_YIELD_MIN_BARS = 21` bars of
  returns otherwise, below which the fund shows no yield. Annualized
  over the window's calendar-day span (365.25-day year).
- Sidecar artifact `public/data/safe-harbors.json`:
  `{ schemaVersion: 1, retrievedAt, funds: [{ symbol, yieldPct|null,
  windowStart|null, windowEnd|null }] }`, written by
  `npm run safe-harbors` (`packages/data/src/safe-harbors/fetch-cli.ts`
  — ~180 calendar days of adjusted closes per fund via the shared
  yahoo-finance2 client + retry). A fund whose fetch fails gets
  `yieldPct: null` and the rest proceed; `scripts/refresh.ts` runs the
  CLI best-effort beside the market-regime stage (before the manifest
  stamp). The loader (`apps/web/src/snapshot/safe-harbors-loader.ts`)
  returns null on any failure and uses the manifest cache-bust like
  every other sidecar.
- The table always renders from the constant (columns: Fund / What it
  is / Yield), **ordered by yield, best first** so the pick is
  at-a-glance; funds without a yield sink to the bottom in list
  order. Yields come from the artifact when present, an em-dash
  otherwise. A footnote states the yield definition and the
  artifact's as-of date.

## Tests

- `packages/core/src/market-regime.test.ts` — band entry (above
  ×1.005 only) / band exit (below ×0.995 only) / in-band holds the
  prior state from either side / all-in-band series keeps the
  Risk-Off seed (ties hold) / entryClose+exitClose exactness
  (appending a close one cent past the level flips, one cent short
  holds) / 199 closes (insufficient) / unsorted + duplicate dates /
  gapped series / partial trailing bar excluded / distance signs.
- `packages/data/src/market-regime/mapper.test.ts` — in-session bar
  marked partial, post-close and weekend bars complete (including
  premarket/weekend fetches where `currentTradingPeriod` already
  advertises the next session), missing or stale `regular.end`
  conservative, null closes dropped, gmtoffset day mapping, sort +
  truncation, quote fields.
- `packages/data/src/market-regime/fetch-core.test.ts` — injected
  fake chart fn → artifact written to disk.
- `packages/core/src/safe-harbors.test.ts` — trailing-yield math
  (exact annualization over the calendar span, window slicing to the
  last 63 bars, short-history acceptance down to the 21-return
  minimum and null below it, unsorted/duplicate/non-finite hygiene).
- `packages/data/src/safe-harbors/fetch-core.test.ts` — injected fake
  chart fn → artifact written; adjclose preferred over close; a
  per-fund fetch failure nulls that fund only.
- Web: `useHashRoute.test.ts` route cases;
  `market-regime-loader.test.ts`; `safe-harbors-loader.test.ts`;
  `MarketRegimeScreen.test.tsx` render tests (both states,
  insufficient, unavailable; harbor table rows, yield formatting,
  em-dash fallbacks); App tab navigation test.
- `e2e/market-regime.spec.ts` — Playwright against the built app
  with `page.route`-stubbed artifact fixtures for both states
  (committed-data e2e can only ever show one state, so this spec
  stubs the sidecar; the rest of the e2e suite still runs on
  committed data). The safe-harbors sidecar is stubbed alongside:
  present in one state's test, failing in the other (em-dash path).

## Out of scope

Trade execution, alerts, history chart, further rule variants beyond
the v2 band (weekly/month-end checks, slope filters — tested and
rejected in `docs/backtest-regime-variants-2026-12-29.md`), any
coupling to ranking, fair-value, or options code.
