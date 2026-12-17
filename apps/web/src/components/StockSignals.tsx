/**
 * Per-stock at-a-glance entry signals (docs/specs/entry-signals.md):
 * a Value dot (does the conservative fair-value tail, p25, sit above
 * the current price?) and a Trend dot (the two standout gates from
 * the 2026-12-16 trend-gate backtest — above the 10-month SMA and
 * within 25% of the 52-week high). Advisory display only; the dots
 * are decorative (aria-hidden) and each state also rides in
 * visually-hidden text, never color alone. Unknown states render a
 * gray dot (not nothing) so table columns stay aligned.
 *
 * The label/kind helpers are exported so the stock-detail entry-check
 * strip renders the exact same wording as the dot tooltips.
 */

import type { StockTrendSignal } from "@stockrank/core";

export type ValueSignalState = "upside" | "stretched" | null;
export type SignalKind = "good" | "bad" | "na";

/** Minimal structural slice of RankedRow.fairValue the dot needs. */
export type ValueSignalSource = { upsideToP25Pct: number | null } | null;

export function valueSignalFor(
  fairValue: ValueSignalSource | undefined,
): ValueSignalState {
  const up = fairValue?.upsideToP25Pct ?? null;
  if (up === null) return null;
  return up > 0 ? "upside" : "stretched";
}

export function valueKindFor(
  fairValue: ValueSignalSource | undefined,
): SignalKind {
  const value = valueSignalFor(fairValue);
  return value === "upside" ? "good" : value === "stretched" ? "bad" : "na";
}

export function valueTitleFor(
  fairValue: ValueSignalSource | undefined,
): string {
  const up = fairValue?.upsideToP25Pct ?? null;
  if (up === null) return "Value: no fair-value estimate";
  return `Value: ${signedPct(up)} to conservative FV`;
}

export function trendKindFor(
  trend: StockTrendSignal | null | undefined,
): SignalKind {
  const state = trend?.state ?? null;
  return state === "pass" ? "good" : state === "fail" ? "bad" : "na";
}

export function trendTitleFor(
  trend: StockTrendSignal | null | undefined,
): string {
  const parts: string[] = [];
  if (trend?.aboveSma10m !== null && trend?.aboveSma10m !== undefined) {
    parts.push(trend.aboveSma10m ? "above 10-mo avg" : "below 10-mo avg");
  }
  if (trend?.pctOffYearHigh !== null && trend?.pctOffYearHigh !== undefined) {
    parts.push(`${trend.pctOffYearHigh.toFixed(0)}% off 52-wk high`);
  }
  if (parts.length === 0) return "Trend: insufficient price history";
  return `Trend: ${parts.join(" · ")}`;
}

function signedPct(v: number): string {
  return `${v > 0 ? "+" : ""}${v.toFixed(0)}%`;
}

export type StockSignalsProps = {
  trend: StockTrendSignal | null | undefined;
  fairValue: ValueSignalSource | undefined;
};

export function StockSignals({ trend, fairValue }: StockSignalsProps) {
  const value = valueSignalFor(fairValue);
  const valueText =
    value === "upside"
      ? "Value upside"
      : value === "stretched"
        ? "Value stretched"
        : "Value unknown";

  const trendState = trend?.state ?? null;
  const trendText =
    trendState === "pass"
      ? "Trend pass"
      : trendState === "fail"
        ? "Trend fail"
        : "Trend unknown";

  return (
    <span className="signal-dots">
      <span
        className={`signal-dot signal-dot--${valueKindFor(fairValue)}`}
        title={valueTitleFor(fairValue)}
        aria-hidden="true"
      />
      <span className="visually-hidden">{valueText}</span>
      <span
        className={`signal-dot signal-dot--${trendKindFor(trend)}`}
        title={trendTitleFor(trend)}
        aria-hidden="true"
      />
      <span className="visually-hidden">{trendText}</span>
    </span>
  );
}
