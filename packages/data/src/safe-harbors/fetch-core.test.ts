import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { SafeHarborsArtifact } from "@stockrank/core";
import { SAFE_HARBOR_FUNDS, SAFE_HARBOR_YIELD_MIN_BARS } from "@stockrank/core";
import {
  fetchSafeHarborsArtifact,
  writeSafeHarborsArtifact,
  type HarborChartResult,
} from "./fetch-core.js";

/** n consecutive weekday quotes ending 2026-12-31, flat growth per bar. */
function quotes(n: number, dailyGrowth: number): HarborChartResult["quotes"] {
  const out: HarborChartResult["quotes"] = [];
  const d = new Date(Date.UTC(2026, 11, 31));
  let i = 0;
  while (out.length < n) {
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) {
      out.unshift({
        date: new Date(d),
        close: 999, // decoy: adjclose must win
        adjclose: 100 * Math.pow(dailyGrowth, n - 1 - i),
      });
      i++;
    }
    d.setUTCDate(d.getUTCDate() - 1);
  }
  return out;
}

let tempDir: string | null = null;
afterEach(() => {
  if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  tempDir = null;
});

describe("fetchSafeHarborsArtifact", () => {
  it("fetches every trusted fund and computes yields from adjclose", async () => {
    const requested: string[] = [];
    const now = new Date("2027-01-02T15:00:00Z");
    const artifact = await fetchSafeHarborsArtifact({
      chart: (symbol, opts) => {
        requested.push(symbol);
        expect(opts.interval).toBe("1d");
        const lookbackDays =
          (now.getTime() - opts.period1.getTime()) / 86400000;
        expect(lookbackDays).toBeGreaterThanOrEqual(150);
        return Promise.resolve({ quotes: quotes(80, 1.0002) });
      },
      now: () => now,
    });
    expect(requested).toEqual(SAFE_HARBOR_FUNDS.map((f) => f.symbol));
    expect(artifact.retrievedAt).toBe("2027-01-02T15:00:00.000Z");
    expect(artifact.funds).toHaveLength(SAFE_HARBOR_FUNDS.length);
    for (const fund of artifact.funds) {
      expect(fund.yieldPct).not.toBeNull();
      // ~5.2%/yr from 2bp/trading-day growth; the point is it is
      // positive, finite, and clearly derived from adjclose (the raw
      // close decoy is flat at 999 and would have produced 0%).
      expect(fund.yieldPct!).toBeGreaterThan(3);
      expect(fund.yieldPct!).toBeLessThan(8);
      expect(fund.windowEnd).toBe("2026-12-31");
    }
  });

  it("falls back to close when adjclose is absent", async () => {
    const artifact = await fetchSafeHarborsArtifact({
      chart: () =>
        Promise.resolve({
          quotes: quotes(80, 1).map((q) => ({
            date: q.date,
            close: 100,
            adjclose: undefined,
          })),
        }),
      now: () => new Date("2027-01-02T15:00:00Z"),
    });
    for (const fund of artifact.funds) expect(fund.yieldPct).toBeCloseTo(0, 6);
  });

  it("nulls a fund whose fetch fails and keeps the rest", async () => {
    const artifact = await fetchSafeHarborsArtifact({
      chart: (symbol) =>
        symbol === "CLIP"
          ? Promise.reject(new Error("rate limited"))
          : Promise.resolve({ quotes: quotes(80, 1.0002) }),
      now: () => new Date("2027-01-02T15:00:00Z"),
    });
    const clip = artifact.funds.find((f) => f.symbol === "CLIP")!;
    expect(clip.yieldPct).toBeNull();
    expect(clip.windowStart).toBeNull();
    expect(clip.windowEnd).toBeNull();
    const others = artifact.funds.filter((f) => f.symbol !== "CLIP");
    expect(others.every((f) => f.yieldPct !== null)).toBe(true);
  });

  it("nulls a fund whose history is too short", async () => {
    const artifact = await fetchSafeHarborsArtifact({
      chart: (symbol) =>
        Promise.resolve({
          quotes: quotes(
            symbol === "BOXX" ? SAFE_HARBOR_YIELD_MIN_BARS : 80,
            1.0002,
          ),
        }),
      now: () => new Date("2027-01-02T15:00:00Z"),
    });
    expect(artifact.funds.find((f) => f.symbol === "BOXX")!.yieldPct).toBeNull();
    expect(artifact.funds.find((f) => f.symbol === "BIL")!.yieldPct).not.toBeNull();
  });
});

describe("writeSafeHarborsArtifact", () => {
  it("writes the artifact as JSON, creating the directory", () => {
    tempDir = mkdtempSync(join(tmpdir(), "harbors-"));
    const artifact: SafeHarborsArtifact = {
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
    const outPath = join(tempDir, "nested", "safe-harbors.json");
    writeSafeHarborsArtifact(artifact, outPath);
    const roundTrip = JSON.parse(
      readFileSync(outPath, "utf8"),
    ) as SafeHarborsArtifact;
    expect(roundTrip).toEqual(artifact);
  });
});
