import { describe, expect, it, vi } from "vitest";
import { loadSnapshot } from "./loader.js";

const SNAPSHOT = { schemaVersion: 1, snapshotDate: "2026-12-22", companies: [] };

function fetchReturning(body: unknown, ok = true): typeof fetch {
  return vi.fn().mockResolvedValue({
    ok,
    status: ok ? 200 : 404,
    json: () => Promise.resolve(body),
  }) as unknown as typeof fetch;
}

describe("loadSnapshot", () => {
  it("returns the parsed snapshot", async () => {
    expect(await loadSnapshot(fetchReturning(SNAPSHOT))).toEqual(SNAPSHOT);
  });

  it("requests the artifact with a cache-busting query param", async () => {
    // GitHub Pages serves with max-age=600; a per-load param defeats
    // the browser + CDN cache so a reload always shows the last deploy.
    const fetchImpl = fetchReturning(SNAPSHOT);
    await loadSnapshot(fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith(
      expect.stringMatching(/\/data\/snapshot-latest\.json\?v=\d+$/),
    );
  });

  it("keys the URL on the provided deploy version (cacheable)", async () => {
    const fetchImpl = fetchReturning(SNAPSHOT);
    await loadSnapshot(fetchImpl, "777");
    expect(fetchImpl).toHaveBeenCalledWith(
      expect.stringMatching(/\/data\/snapshot-latest\.json\?v=777$/),
    );
  });

  it("throws on a non-OK response", async () => {
    await expect(loadSnapshot(fetchReturning(SNAPSHOT, false))).rejects.toThrow(
      /HTTP 404/,
    );
  });

  it("throws on an unsupported schemaVersion", async () => {
    await expect(
      loadSnapshot(fetchReturning({ ...SNAPSHOT, schemaVersion: 99 })),
    ).rejects.toThrow(/schemaVersion/);
  });
});
