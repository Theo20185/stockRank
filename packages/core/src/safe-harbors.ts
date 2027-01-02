/**
 * Safe-harbor menu for the Market page: the near-risk-free funds the
 * user trusts for the Risk-Off leg, plus the trailing realized-yield
 * math shared by the sidecar fetch and the page. Yield is the trailing
 * ~3-month total return annualized from ADJUSTED closes — net of each
 * fund's expense ratio, and identical in meaning for monthly
 * distributors (BIL/SGOV/CLIP/USFR/TFLO) and for BOXX's price accrual,
 * because adjusted closes fold distributions back in. It is a realized
 * figure, deliberately NOT an SEC 7-/30-day yield (not available from
 * the chart API), and the page labels it as such.
 *
 * Display-only — nothing in the ranking / fair-value paths consumes
 * this. See docs/specs/market-regime.md, "Safe-harbor table".
 */

export const SAFE_HARBORS_SCHEMA_VERSION = 1;

/** Target trailing window, in daily returns (~3 months of bars). */
export const SAFE_HARBOR_YIELD_BARS = 63;

/** Shortest acceptable window, in daily returns; below this the fund
 * shows no yield rather than an annualized accident. */
export const SAFE_HARBOR_YIELD_MIN_BARS = 21;

export type SafeHarborFund = {
  symbol: string;
  name: string;
  /** One line: what the fund holds and how it pays. */
  note: string;
};

/** Treasury-backed by design: bill ETFs, floating-rate Treasury ETFs,
 * and the box-spread accruer. Credit-risk cash funds (JPST/ICSH/FLOT)
 * are deliberately excluded. */
export const SAFE_HARBOR_FUNDS: readonly SafeHarborFund[] = [
  {
    symbol: "BIL",
    name: "SPDR Bloomberg 1–3 Month T-Bill ETF",
    note: "1–3 month Treasury bills; pays monthly.",
  },
  {
    symbol: "BOXX",
    name: "Alpha Architect 1–3 Month Box ETF",
    note: "Box spreads earning ≈ the T-bill rate; accrues in price, no distributions.",
  },
  {
    symbol: "SGOV",
    name: "iShares 0–3 Month Treasury Bond ETF",
    note: "0–3 month Treasury bills; pays monthly.",
  },
  {
    symbol: "CLIP",
    name: "Global X 1–3 Month T-Bill ETF",
    note: "1–3 month Treasury bills; lowest fee of the T-bill trio; pays monthly.",
  },
  {
    symbol: "USFR",
    name: "WisdomTree Floating Rate Treasury Fund",
    note: "Floating-rate Treasury notes; coupons reset weekly with the 13-week bill auction; pays monthly.",
  },
  {
    symbol: "TFLO",
    name: "iShares Treasury Floating Rate Bond ETF",
    note: "Floating-rate Treasury notes; coupons reset weekly with the 13-week bill auction; pays monthly.",
  },
];

export type SafeHarborBar = {
  /** Calendar date, YYYY-MM-DD. */
  date: string;
  /** Distribution-adjusted close (adjclose); for accruers it equals
   * the raw close. */
  adjClose: number;
};

export type SafeHarborYield = {
  /** Trailing total return annualized over the window's calendar
   * span, in percent (365.25-day year). */
  yieldPct: number;
  windowStart: string;
  windowEnd: string;
};

/** One fund's row in the sidecar artifact. Null yield = fetch failed
 * or history too short; the page renders an em-dash. */
export type SafeHarborFundEntry = {
  symbol: string;
  yieldPct: number | null;
  windowStart: string | null;
  windowEnd: string | null;
};

/** Shape of public/data/safe-harbors.json, written by the ingest side
 * (packages/data/src/safe-harbors) and read by the web loader. */
export type SafeHarborsArtifact = {
  schemaVersion: number;
  /** Fetch wall-clock time (UTC ISO). */
  retrievedAt: string;
  funds: SafeHarborFundEntry[];
};

export function computeTrailingYieldPct(
  bars: SafeHarborBar[],
): SafeHarborYield | null {
  // Finite, positive closes only; order not trusted. Duplicate dates:
  // the later entry wins (stable sort keeps input order among equals,
  // matching computeMarketRegime's hygiene).
  const sorted = [...bars]
    .filter((b) => Number.isFinite(b.adjClose) && b.adjClose > 0)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const byDate = new Map<string, number>();
  for (const b of sorted) byDate.set(b.date, b.adjClose);
  const clean = [...byDate.entries()];

  if (clean.length < SAFE_HARBOR_YIELD_MIN_BARS + 1) return null;

  const window = clean.slice(-(SAFE_HARBOR_YIELD_BARS + 1));
  const [startDate, startClose] = window[0]!;
  const [endDate, endClose] = window[window.length - 1]!;
  const days = (Date.parse(endDate) - Date.parse(startDate)) / 86400000;
  if (!(days > 0)) return null;

  const annualized = Math.pow(endClose / startClose, 365.25 / days) - 1;
  return {
    yieldPct: annualized * 100,
    windowStart: startDate,
    windowEnd: endDate,
  };
}
