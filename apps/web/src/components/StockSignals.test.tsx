import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import type { StockTrendSignal } from "@stockrank/core";
import { StockSignals, valueSignalFor } from "./StockSignals.js";

function trend(overrides: Partial<StockTrendSignal> = {}): StockTrendSignal {
  return {
    state: "pass",
    aboveSma10m: true,
    nearHigh: true,
    smaDistancePct: 4.2,
    pctOffYearHigh: 8.1,
    ...overrides,
  };
}

describe("valueSignalFor", () => {
  it("maps positive conservative upside to 'upside'", () => {
    expect(valueSignalFor({ upsideToP25Pct: 31.7 })).toBe("upside");
  });

  it("maps zero and negative upside to 'stretched'", () => {
    expect(valueSignalFor({ upsideToP25Pct: 0 })).toBe("stretched");
    expect(valueSignalFor({ upsideToP25Pct: -12.3 })).toBe("stretched");
  });

  it("maps missing fair value to null", () => {
    expect(valueSignalFor(null)).toBeNull();
    expect(valueSignalFor({ upsideToP25Pct: null })).toBeNull();
  });
});

describe("<StockSignals />", () => {
  it("renders green dots with hidden text and magnitude tooltips when both pass", () => {
    const { container } = render(
      <StockSignals
        trend={trend()}
        fairValue={{ upsideToP25Pct: 31.7 }}
      />,
    );
    const dots = container.querySelectorAll(".signal-dot");
    expect(dots.length).toBe(2);
    const [value, trendDot] = [...dots];
    expect(value!.className).toContain("signal-dot--good");
    expect(trendDot!.className).toContain("signal-dot--good");
    expect(value!.getAttribute("title")).toBe("Value: +32% to conservative FV");
    expect(trendDot!.getAttribute("title")).toBe(
      "Trend: above 10-mo avg · 8% off 52-wk high",
    );
    expect(screen.getByText("Value upside")).toHaveClass("visually-hidden");
    expect(screen.getByText("Trend pass")).toHaveClass("visually-hidden");
  });

  it("renders red dots with the failing legs named", () => {
    const { container } = render(
      <StockSignals
        trend={trend({
          state: "fail",
          aboveSma10m: false,
          nearHigh: false,
          smaDistancePct: -9.5,
          pctOffYearHigh: 31.4,
        })}
        fairValue={{ upsideToP25Pct: -12.3 }}
      />,
    );
    const [value, trendDot] = [...container.querySelectorAll(".signal-dot")];
    expect(value!.className).toContain("signal-dot--bad");
    expect(trendDot!.className).toContain("signal-dot--bad");
    expect(value!.getAttribute("title")).toBe(
      "Value: -12% to conservative FV",
    );
    expect(trendDot!.getAttribute("title")).toBe(
      "Trend: below 10-mo avg · 31% off 52-wk high",
    );
    expect(screen.getByText("Value stretched")).toHaveClass("visually-hidden");
    expect(screen.getByText("Trend fail")).toHaveClass("visually-hidden");
  });

  it("renders gray dots when both signals are unknown", () => {
    const { container } = render(
      <StockSignals
        trend={trend({
          state: null,
          aboveSma10m: null,
          nearHigh: null,
          smaDistancePct: null,
          pctOffYearHigh: null,
        })}
        fairValue={null}
      />,
    );
    const [value, trendDot] = [...container.querySelectorAll(".signal-dot")];
    expect(value!.className).toContain("signal-dot--na");
    expect(trendDot!.className).toContain("signal-dot--na");
    expect(value!.getAttribute("title")).toBe("Value: no fair-value estimate");
    expect(trendDot!.getAttribute("title")).toBe(
      "Trend: insufficient price history",
    );
    expect(screen.getByText("Value unknown")).toHaveClass("visually-hidden");
    expect(screen.getByText("Trend unknown")).toHaveClass("visually-hidden");
  });

  it("renders gray dots when trend is missing entirely (old rows)", () => {
    const { container } = render(
      <StockSignals trend={null} fairValue={null} />,
    );
    const [, trendDot] = [...container.querySelectorAll(".signal-dot")];
    expect(trendDot!.className).toContain("signal-dot--na");
  });

  it("names only the known leg when a trend leg is null", () => {
    const { container } = render(
      <StockSignals
        trend={trend({
          state: "fail",
          aboveSma10m: null,
          nearHigh: false,
          smaDistancePct: null,
          pctOffYearHigh: 54.5,
        })}
        fairValue={{ upsideToP25Pct: 5 }}
      />,
    );
    const [, trendDot] = [...container.querySelectorAll(".signal-dot")];
    expect(trendDot!.getAttribute("title")).toBe(
      "Trend: 55% off 52-wk high",
    );
  });
});
