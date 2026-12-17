import { describe, expect, it } from "vitest";
import { engineSignal, trendState, valueSignal } from "./engine-signals.js";

describe("valueSignal — shipped valueSignalFor semantics (upside when > 0, ties stretched)", () => {
  it("positive upside is green", () => {
    expect(valueSignal(31.7)).toBe(true);
    expect(valueSignal(0.01)).toBe(true);
  });

  it("zero and negative upside are red (ties fail)", () => {
    expect(valueSignal(0)).toBe(false);
    expect(valueSignal(-12.3)).toBe(false);
  });

  it("null (no fair-value range) is unknown", () => {
    expect(valueSignal(null)).toBeNull();
  });

  it("non-finite upside is unknown, never a pass", () => {
    expect(valueSignal(Number.NaN)).toBeNull();
    expect(valueSignal(Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe("trendState — shipped computeStockTrend combine (fail if either false, pass only if both true)", () => {
  it("both legs true passes", () => {
    expect(trendState(true, true)).toBe(true);
  });

  it("either false fails, even when the other leg is unknown", () => {
    expect(trendState(false, true)).toBe(false);
    expect(trendState(true, false)).toBe(false);
    expect(trendState(false, false)).toBe(false);
    expect(trendState(null, false)).toBe(false);
    expect(trendState(false, null)).toBe(false);
  });

  it("no false leg but an unknown leg is unknown", () => {
    expect(trendState(null, true)).toBeNull();
    expect(trendState(true, null)).toBeNull();
    expect(trendState(null, null)).toBeNull();
  });
});

describe("engineSignal — both dots green, same precedence (any red → fail; green+gray → unknown)", () => {
  it("both green passes", () => {
    expect(engineSignal(true, true)).toBe(true);
  });

  it("any red fails regardless of the other dot", () => {
    expect(engineSignal(false, true)).toBe(false);
    expect(engineSignal(true, false)).toBe(false);
    expect(engineSignal(false, false)).toBe(false);
    expect(engineSignal(null, false)).toBe(false);
    expect(engineSignal(false, null)).toBe(false);
  });

  it("green plus gray is unknown, not a pass", () => {
    expect(engineSignal(true, null)).toBeNull();
    expect(engineSignal(null, true)).toBeNull();
    expect(engineSignal(null, null)).toBeNull();
  });
});
