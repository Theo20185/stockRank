import { describe, expect, it, vi } from "vitest";
import type { FvTrendArtifact } from "@stockrank/core";
import type { RankedRow } from "@stockrank/ranking";
import { applyFvTrend, loadFvTrend } from "./fv-trend-loader.js";

/**
 * The 2026-09-21 gap survey misread this seam as broken because the
 * serialized snapshot carries the rank()-time "insufficient_data"
 * stub BY DESIGN and the override lives client-side — and nothing
 * tested it, so the misread was possible in either direction. These
 * tests pin the join.
 */

function rowStub(symbol: string): RankedRow {
  return { symbol, fvTrend: "insufficient_data" } as unknown as RankedRow;
}

function artifact(symbols: FvTrendArtifact["symbols"]): FvTrendArtifact {
  return {
    generatedAt: "2026-10-28T00:00:00.000Z",
    windowYears: 2,
    slopeThresholdPctPerYear: 5,
    symbols,
  } as FvTrendArtifact;
}

describe("loadFvTrend", () => {
  it("requests the artifact with a cache-busting query param", async () => {
    // GitHub Pages serves with max-age=600; a per-load param defeats
    // the browser + CDN cache so a reload always shows the last deploy.
    const body = artifact({} as FvTrendArtifact["symbols"]);
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(body),
    }) as unknown as typeof fetch;
    expect(await loadFvTrend(fetchImpl)).toEqual(body);
    expect(fetchImpl).toHaveBeenCalledWith(
      expect.stringMatching(/\/data\/fv-trend\.json\?v=\d+$/),
    );
  });

  it("keys the URL on the provided deploy version (cacheable)", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(artifact({} as FvTrendArtifact["symbols"])),
    }) as unknown as typeof fetch;
    await loadFvTrend(fetchImpl, "777");
    expect(fetchImpl).toHaveBeenCalledWith(
      expect.stringMatching(/\/data\/fv-trend\.json\?v=777$/),
    );
  });

  it("returns null when the fetch throws", async () => {
    const failing = vi
      .fn()
      .mockRejectedValue(new Error("offline")) as unknown as typeof fetch;
    expect(await loadFvTrend(failing)).toBeNull();
  });
});

describe("applyFvTrend", () => {
  it("overrides the rank()-time stub with the artifact's trend", () => {
    const rows = [rowStub("DECK"), rowStub("NVDA")];
    applyFvTrend(rows, artifact({
      DECK: { trend: "declining" },
      NVDA: { trend: "improving" },
    } as FvTrendArtifact["symbols"]));
    expect(rows[0]!.fvTrend).toBe("declining");
    expect(rows[1]!.fvTrend).toBe("improving");
  });

  it("leaves rows absent from the artifact at insufficient_data", () => {
    const rows = [rowStub("XYZ")];
    applyFvTrend(rows, artifact({} as FvTrendArtifact["symbols"]));
    expect(rows[0]!.fvTrend).toBe("insufficient_data");
  });

  it("is a no-op when the artifact failed to load (null)", () => {
    const rows = [rowStub("DECK")];
    applyFvTrend(rows, null);
    expect(rows[0]!.fvTrend).toBe("insufficient_data");
  });
});
