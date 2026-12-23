import { describe, expect, it, vi } from "vitest";
import type { MarketRegimeArtifact } from "@stockrank/core";
import { loadMarketRegime } from "./market-regime-loader.js";

const ARTIFACT: MarketRegimeArtifact = {
  schemaVersion: 1,
  symbol: "^GSPC",
  retrievedAt: "2026-12-12T01:00:00.000Z",
  currentPrice: 5951.25,
  currentPriceTime: "2026-12-11T21:00:00.000Z",
  closes: [{ date: "2026-12-11", close: 5950 }],
};

function fetchReturning(body: unknown, ok = true): typeof fetch {
  return vi.fn().mockResolvedValue({
    ok,
    status: ok ? 200 : 404,
    json: () => Promise.resolve(body),
  }) as unknown as typeof fetch;
}

describe("loadMarketRegime", () => {
  it("returns the parsed artifact", async () => {
    expect(await loadMarketRegime(fetchReturning(ARTIFACT))).toEqual(ARTIFACT);
  });

  it("requests the artifact with a cache-busting query param", async () => {
    // GitHub Pages serves with max-age=600; a per-load param defeats
    // the browser + CDN cache so a reload always shows the last deploy.
    const fetchImpl = fetchReturning(ARTIFACT);
    await loadMarketRegime(fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith(
      expect.stringMatching(/\/data\/market-regime\.json\?v=\d+$/),
    );
  });

  it("keys the URL on the provided deploy version (cacheable)", async () => {
    const fetchImpl = fetchReturning(ARTIFACT);
    await loadMarketRegime(fetchImpl, "777");
    expect(fetchImpl).toHaveBeenCalledWith(
      expect.stringMatching(/\/data\/market-regime\.json\?v=777$/),
    );
  });

  it("returns null on a non-OK response", async () => {
    expect(await loadMarketRegime(fetchReturning(ARTIFACT, false))).toBeNull();
  });

  it("returns null on an unsupported schemaVersion", async () => {
    expect(
      await loadMarketRegime(fetchReturning({ ...ARTIFACT, schemaVersion: 2 })),
    ).toBeNull();
  });

  it("returns null when the fetch throws", async () => {
    const failing = vi
      .fn()
      .mockRejectedValue(new Error("offline")) as unknown as typeof fetch;
    expect(await loadMarketRegime(failing)).toBeNull();
  });
});
