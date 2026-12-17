import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import type { RankedRow } from "@stockrank/ranking";
import { RankedTable } from "./RankedTable.js";

function row(symbol: string, overrides: Partial<RankedRow> = {}): RankedRow {
  return {
    symbol,
    name: `${symbol} Corp`,
    sector: "Industrials",
    industry: "Industrial Conglomerates",
    marketCap: 1_000_000_000,
    price: 100,
    bid: null,
    ask: null,
    composite: 50,
    industryRank: 1,
    universeRank: 1,
    pctOffYearHigh: 10,
    pctAboveYearLow: 20,
    categoryScores: {
      valuation: 50,
      health: 50,
      quality: 50,
      shareholderReturn: 50,
      growth: 50,
      momentum: 50,
    },
    factorDetails: [],
    missingFactors: [],
    fairValue: null,
    negativeEquity: false,
    optionsLiquid: true,
    annualDividend: 0,
    fvTrend: "insufficient_data",
    fundamentalsDirection: "insufficient_data",
    trend: {
      state: "pass",
      aboveSma10m: true,
      nearHigh: true,
      smaDistancePct: 3.2,
      pctOffYearHigh: 10,
    },
    ...overrides,
  } as RankedRow;
}

describe("<RankedTable /> — entry-signal dots", () => {
  it("renders a Signals column with one dot pair per row", () => {
    const rows = [
      row("AAA", {
        universeRank: 1,
        fairValue: {
          range: { p25: 120, median: 130, p75: 140 },
          current: 100,
          upsideToP25Pct: 20,
          upsideToMedianPct: 30,
          confidence: "high",
        } as RankedRow["fairValue"],
      }),
      row("BBB", {
        universeRank: 2,
        trend: {
          state: "fail",
          aboveSma10m: false,
          nearHigh: false,
          smaDistancePct: -8,
          pctOffYearHigh: 40,
        },
      }),
    ];
    const { container } = render(
      <RankedTable rows={rows} selectedSymbol={null} onSelect={() => {}} />,
    );
    expect(screen.getByText("Signals")).toBeInTheDocument();
    const dots = container.querySelectorAll(".signal-dot");
    expect(dots.length).toBe(4);
    // AAA: value upside + trend pass → two good dots.
    expect(container.querySelectorAll(".signal-dot--good").length).toBe(2);
    // BBB: no fair value (gray) + trend fail (red).
    expect(container.querySelectorAll(".signal-dot--bad").length).toBe(1);
    expect(container.querySelectorAll(".signal-dot--na").length).toBe(1);
  });

  it("renders gray dots for rows whose trend is missing (old data)", () => {
    const legacy = row("CCC");
    // Simulate a row produced before the trend field existed.
    delete (legacy as Record<string, unknown>).trend;
    const { container } = render(
      <RankedTable rows={[legacy]} selectedSymbol={null} onSelect={() => {}} />,
    );
    // Value (no FV) and trend (missing) both gray.
    expect(container.querySelectorAll(".signal-dot--na").length).toBe(2);
  });
});
