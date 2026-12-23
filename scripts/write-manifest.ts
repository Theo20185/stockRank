#!/usr/bin/env tsx
/**
 * Stamp public/data/manifest.json — the freshness anchor for the web
 * app's artifact caching (docs/specs/market-regime.md, "Freshness &
 * caching"). The app fetches this tiny file with a per-load cache
 * buster and keys the big artifact URLs (snapshot-latest, fv-trend,
 * market-regime) on its `version`, so browsers re-download them only
 * when a refresh actually produced new data.
 *
 * Runs as a refresh stage AFTER every artifact writer so the stamp
 * postdates them all.
 *
 * Usage:
 *   npx tsx scripts/write-manifest.ts
 */

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export type ArtifactManifest = {
  schemaVersion: 1;
  version: string;
  generatedAt: string;
};

export function buildManifest(now: Date = new Date()): ArtifactManifest {
  return {
    schemaVersion: 1,
    version: String(now.getTime()),
    generatedAt: now.toISOString(),
  };
}

export function writeManifest(dataDir: string, now: Date = new Date()): string {
  const path = join(dataDir, "manifest.json");
  writeFileSync(path, JSON.stringify(buildManifest(now), null, 2) + "\n");
  return path;
}

// CLI entry (npm scripts run from the repo root).
const isMain =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const path = writeManifest(join(process.cwd(), "public", "data"));
  console.log(`wrote: ${path}`);
}
