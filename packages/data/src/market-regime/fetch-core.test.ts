import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { MarketRegimeArtifact } from "@stockrank/core";
import { fetchMarketRegimeArtifact, writeMarketRegimeArtifact } from "./fetch-core.js";
import type { RegimeChartResult } from "./mapper.js";

const CHART: RegimeChartResult = {
  quotes: [
    { date: new Date("2026-12-10T14:30:00Z"), close: 5900 },
    { date: new Date("2026-12-11T14:30:00Z"), close: 5950 },
  ],
  meta: {
    regularMarketPrice: 5951.25,
    regularMarketTime: new Date("2026-12-11T21:00:00Z"),
    gmtoffset: -18000,
    currentTradingPeriod: {
      regular: { end: new Date("2026-12-11T21:00:00Z") },
    },
  },
};

let tempDir: string | null = null;
afterEach(() => {
  if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  tempDir = null;
});

describe("fetchMarketRegimeArtifact", () => {
  it("requests ~500 calendar days of ^GSPC daily bars and maps the result", async () => {
    let requested: { symbol: string; period1: Date; interval: string } | null =
      null;
    const now = new Date("2026-12-12T01:00:00Z");
    const artifact = await fetchMarketRegimeArtifact({
      chart: (symbol, opts) => {
        requested = { symbol, period1: opts.period1, interval: opts.interval };
        return Promise.resolve(CHART);
      },
      now: () => now,
    });
    expect(requested!.symbol).toBe("^GSPC");
    expect(requested!.interval).toBe("1d");
    const lookbackDays =
      (now.getTime() - requested!.period1.getTime()) / 86400000;
    expect(lookbackDays).toBeGreaterThanOrEqual(450);
    expect(artifact.symbol).toBe("^GSPC");
    expect(artifact.retrievedAt).toBe("2026-12-12T01:00:00.000Z");
    expect(artifact.currentPrice).toBe(5951.25);
    expect(artifact.closes).toHaveLength(2);
  });
});

describe("writeMarketRegimeArtifact", () => {
  it("writes the artifact as JSON, creating the directory", () => {
    tempDir = mkdtempSync(join(tmpdir(), "regime-"));
    const artifact: MarketRegimeArtifact = {
      schemaVersion: 1,
      symbol: "^GSPC",
      retrievedAt: "2026-12-12T01:00:00.000Z",
      currentPrice: 5951.25,
      currentPriceTime: "2026-12-11T21:00:00.000Z",
      closes: [{ date: "2026-12-11", close: 5950 }],
    };
    const outPath = join(tempDir, "nested", "market-regime.json");
    writeMarketRegimeArtifact(artifact, outPath);
    const roundTrip = JSON.parse(
      readFileSync(outPath, "utf8"),
    ) as MarketRegimeArtifact;
    expect(roundTrip).toEqual(artifact);
  });
});
