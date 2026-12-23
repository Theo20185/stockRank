import { describe, expect, it, vi } from "vitest";
import { loadArtifactVersion } from "./manifest-loader.js";

const MANIFEST = {
  schemaVersion: 1,
  version: "1798000000000",
  generatedAt: "2026-12-23T15:00:00.000Z",
};

function fetchReturning(body: unknown, ok = true): typeof fetch {
  return vi.fn().mockResolvedValue({
    ok,
    status: ok ? 200 : 404,
    json: () => Promise.resolve(body),
  }) as unknown as typeof fetch;
}

describe("loadArtifactVersion", () => {
  it("returns the manifest's version string", async () => {
    expect(await loadArtifactVersion(fetchReturning(MANIFEST))).toBe(
      "1798000000000",
    );
  });

  it("fetches the manifest itself with a per-load cache buster", async () => {
    // The manifest is the freshness anchor — ITS fetch must never be
    // servable from cache, so it busts with the clock, not a version.
    const fetchImpl = fetchReturning(MANIFEST);
    await loadArtifactVersion(fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith(
      expect.stringMatching(/\/data\/manifest\.json\?v=\d+$/),
    );
  });

  it("returns null on a non-OK response (pre-manifest deploys)", async () => {
    expect(await loadArtifactVersion(fetchReturning(MANIFEST, false))).toBeNull();
  });

  it("returns null on an unsupported schemaVersion", async () => {
    expect(
      await loadArtifactVersion(fetchReturning({ ...MANIFEST, schemaVersion: 2 })),
    ).toBeNull();
  });

  it("returns null when version is missing or not a string", async () => {
    expect(
      await loadArtifactVersion(fetchReturning({ schemaVersion: 1 })),
    ).toBeNull();
    expect(
      await loadArtifactVersion(
        fetchReturning({ schemaVersion: 1, version: 123 }),
      ),
    ).toBeNull();
  });

  it("returns null when the fetch throws", async () => {
    const failing = vi
      .fn()
      .mockRejectedValue(new Error("offline")) as unknown as typeof fetch;
    expect(await loadArtifactVersion(failing)).toBeNull();
  });
});
