import { describe, expect, it, vi } from "vitest";
import type { SafeHarborsArtifact } from "@stockrank/core";
import { loadSafeHarbors } from "./safe-harbors-loader.js";

const ARTIFACT: SafeHarborsArtifact = {
  schemaVersion: 1,
  retrievedAt: "2027-01-02T15:00:00.000Z",
  funds: [
    {
      symbol: "BIL",
      yieldPct: 4.31,
      windowStart: "2026-10-01",
      windowEnd: "2026-12-31",
    },
  ],
};

function fetchReturning(body: unknown, ok = true): typeof fetch {
  return vi.fn().mockResolvedValue({
    ok,
    status: ok ? 200 : 404,
    json: () => Promise.resolve(body),
  }) as unknown as typeof fetch;
}

describe("loadSafeHarbors", () => {
  it("returns the parsed artifact", async () => {
    expect(await loadSafeHarbors(fetchReturning(ARTIFACT))).toEqual(ARTIFACT);
  });

  it("requests the artifact with a cache-busting query param", async () => {
    const fetchImpl = fetchReturning(ARTIFACT);
    await loadSafeHarbors(fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith(
      expect.stringMatching(/\/data\/safe-harbors\.json\?v=\d+$/),
    );
  });

  it("keys the URL on the provided deploy version (cacheable)", async () => {
    const fetchImpl = fetchReturning(ARTIFACT);
    await loadSafeHarbors(fetchImpl, "777");
    expect(fetchImpl).toHaveBeenCalledWith(
      expect.stringMatching(/\/data\/safe-harbors\.json\?v=777$/),
    );
  });

  it("returns null on a non-OK response", async () => {
    expect(await loadSafeHarbors(fetchReturning(ARTIFACT, false))).toBeNull();
  });

  it("returns null on an unsupported schemaVersion", async () => {
    expect(
      await loadSafeHarbors(fetchReturning({ ...ARTIFACT, schemaVersion: 2 })),
    ).toBeNull();
  });

  it("returns null when the fetch throws", async () => {
    const failing = vi
      .fn()
      .mockRejectedValue(new Error("offline")) as unknown as typeof fetch;
    expect(await loadSafeHarbors(failing)).toBeNull();
  });
});
