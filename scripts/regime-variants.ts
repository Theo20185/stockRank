/**
 * Pure engine for the market-regime variant backtest
 * (scripts/backtest-regime-variants.ts). Signal state machines for the
 * shipped 200-day-MA rule and its stricter-entry variants, a daily-reset
 * leveraged-sleeve simulator, and the headline metrics. No I/O here —
 * everything is unit-tested in regime-variants.test.ts.
 */

export type Variant =
  | { kind: "plain" }
  /** Enter only above MA·(1+band); exit at the plain cross (close ≤ MA). */
  | { kind: "entryBand"; band: number }
  /** Enter above MA·(1+band); exit only below MA·(1−band). */
  | { kind: "symBand"; band: number }
  /** Enter after `days` consecutive closes above the MA; exit immediately. */
  | { kind: "confirm"; days: number }
  /** Plain cross evaluated only on each month's last trading day. */
  | { kind: "monthEnd" }
  /** Enter above a rising MA (vs `lookback` bars ago); exit at the cross. */
  | { kind: "slope"; lookback: number };

export function smaSeries(values: number[], window: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i]!;
    if (i >= window) sum -= values[i - window]!;
    if (i >= window - 1) out[i] = sum / window;
  }
  return out;
}

/** True on the last bar of each calendar month present in the series
 * (the series' final bar always ends its own, possibly partial, month). */
export function lastTradingDayOfMonthFlags(dates: string[]): boolean[] {
  return dates.map((d, i) => {
    const next = dates[i + 1];
    return next === undefined || next.slice(0, 7) !== d.slice(0, 7);
  });
}

/**
 * Signal state after each close. The state machine starts out of the
 * market and sees only completed closes — execution lag is applied
 * separately (applyLag).
 */
export function signalSeries(
  variant: Variant,
  closes: number[],
  ma: Array<number | null>,
  dates: string[],
): boolean[] {
  const n = closes.length;
  const out = new Array<boolean>(n).fill(false);
  const monthEnd =
    variant.kind === "monthEnd" ? lastTradingDayOfMonthFlags(dates) : [];
  let state = false;
  let streak = 0;
  for (let t = 0; t < n; t++) {
    const m = ma[t];
    const close = closes[t]!;
    if (m === null || m === undefined) {
      state = false;
      streak = 0;
      out[t] = state;
      continue;
    }
    const above = close > m;
    switch (variant.kind) {
      case "plain":
        state = above;
        break;
      case "entryBand":
        state = state ? above : close > m * (1 + variant.band);
        break;
      case "symBand":
        state = state ? !(close < m * (1 - variant.band)) : close > m * (1 + variant.band);
        break;
      case "confirm":
        streak = above ? streak + 1 : 0;
        state = state ? above : streak >= variant.days;
        break;
      case "monthEnd":
        if (monthEnd[t]) state = above;
        break;
      case "slope": {
        if (state) {
          state = above;
        } else {
          const prev = ma[t - variant.lookback];
          const rising = prev !== null && prev !== undefined && m > prev;
          state = above && rising;
        }
        break;
      }
    }
    out[t] = state;
  }
  return out;
}

/** Position actually held during bar t = signal from `lag` bars earlier. */
export function applyLag(
  signal: boolean[],
  lag: number,
  initial: boolean,
): boolean[] {
  return signal.map((_, t) => (t - lag >= 0 ? signal[t - lag]! : initial));
}

/** Position changes, and round trips spending fewer than 21 bars in. */
export function switchStats(pos: boolean[]): {
  switches: number;
  shortRoundTrips: number;
} {
  let switches = 0;
  let shortRoundTrips = 0;
  let enteredAt: number | null = null;
  for (let t = 1; t < pos.length; t++) {
    if (pos[t] === pos[t - 1]) continue;
    switches++;
    if (pos[t]) {
      enteredAt = t;
    } else {
      if (enteredAt !== null && t - enteredAt < 21) shortRoundTrips++;
      enteredAt = null;
    }
  }
  return { switches, shortRoundTrips };
}

const TRADING_DAYS = 252;

export type SleeveParams = {
  /** Position held during each bar (already lagged). */
  pos: boolean[];
  /** Total-return daily returns of the index, as decimals. */
  trDaily: number[];
  /** Risk-free rate per bar, annualized percent (e.g. 4.28). */
  rfAnnualPct: number[];
  leverage: number;
  /** Fund expense ratio, annual decimal (e.g. 0.0091). */
  erAnnual: number;
  /** Extra financing spread over rf on the borrowed (L−1)×, annual decimal. */
  borrowSpreadAnnual: number;
  /** Off-leg (T-bill fund) expense ratio, annual decimal. */
  offErAnnual: number;
  /** Cost per position change, decimal of wealth (e.g. 0.0005). */
  switchCost: number;
};

/**
 * Daily-reset sleeve: while in, each bar earns
 *   L·tr − (L−1)·(rf + spread)/252 − ER/252;
 * while out, rf/252 − offER/252. A switch costs `switchCost` on the bar
 * the position changes. Returns the wealth path (base 1.0 before bar 0).
 */
export function simulateSleeve(p: SleeveParams): {
  wealth: number[];
  switches: number;
} {
  const n = p.pos.length;
  const wealth = new Array<number>(n);
  let w = 1;
  let switches = 0;
  for (let t = 0; t < n; t++) {
    const rf = p.rfAnnualPct[t]! / 100;
    const r = p.pos[t]
      ? p.leverage * p.trDaily[t]! -
        ((p.leverage - 1) * (rf + p.borrowSpreadAnnual)) / TRADING_DAYS -
        p.erAnnual / TRADING_DAYS
      : rf / TRADING_DAYS - p.offErAnnual / TRADING_DAYS;
    w *= 1 + r;
    if (t > 0 && p.pos[t] !== p.pos[t - 1]) {
      w *= 1 - p.switchCost;
      switches++;
    }
    wealth[t] = w;
  }
  return { wealth, switches };
}

/** dates[0] is the base close (wealth 1.0); dates[i+1] belongs to wealth[i]. */
export function cagrFromWealth(wealth: number[], dates: string[]): number {
  const days =
    (Date.parse(dates[dates.length - 1]!) - Date.parse(dates[0]!)) / 86400000;
  const years = days / 365.25;
  return wealth[wealth.length - 1]! ** (1 / years) - 1;
}

export function maxDrawdown(wealth: number[]): number {
  let peak = 1;
  let worst = 0;
  for (const w of wealth) {
    if (w > peak) peak = w;
    const dd = 1 - w / peak;
    if (dd > worst) worst = dd;
  }
  return worst;
}
