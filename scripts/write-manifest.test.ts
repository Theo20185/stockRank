import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildManifest, writeManifest } from "./write-manifest.js";

describe("buildManifest", () => {
  it("stamps schemaVersion 1, a ms-epoch version string, and the ISO time", () => {
    const now = new Date("2026-12-23T15:00:00.000Z");
    expect(buildManifest(now)).toEqual({
      schemaVersion: 1,
      version: String(now.getTime()),
      generatedAt: "2026-12-23T15:00:00.000Z",
    });
  });
});

describe("writeManifest", () => {
  it("writes manifest.json into the given data dir and returns the path", () => {
    const dir = mkdtempSync(join(tmpdir(), "stockrank-manifest-"));
    const now = new Date("2026-12-23T15:00:00.000Z");
    const path = writeManifest(dir, now);
    expect(path).toBe(join(dir, "manifest.json"));
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(buildManifest(now));
  });
});
