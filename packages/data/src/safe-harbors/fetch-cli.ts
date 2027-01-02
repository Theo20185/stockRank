/**
 * Standalone safe-harbors fetch CLI. Pulls ~180 calendar days of
 * adjusted daily closes for each trusted harbor fund and writes
 * public/data/safe-harbors.json for the Market tab's harbor table.
 * scripts/refresh.ts runs this as a best-effort step each refresh;
 * it is also safe to run ad hoc.
 *
 * Usage:
 *   npm run safe-harbors
 *   npm run safe-harbors -- --out path/to/safe-harbors.json
 */

import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  fetchSafeHarborsArtifact,
  writeSafeHarborsArtifact,
} from "./fetch-core.js";

function repoRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
}

function parseOutPath(argv: string[]): string {
  const defaultOut = resolve(repoRoot(), "public/data/safe-harbors.json");
  const idx = argv.indexOf("--out");
  if (idx === -1) return defaultOut;
  const value = argv[idx + 1];
  if (!value) throw new Error("--out requires a path");
  return resolve(value);
}

async function main(): Promise<void> {
  const outPath = parseOutPath(process.argv.slice(2));
  const artifact = await fetchSafeHarborsArtifact();
  writeSafeHarborsArtifact(artifact, outPath);

  for (const fund of artifact.funds) {
    const summary =
      fund.yieldPct === null
        ? "no yield (fetch failed or history too short)"
        : `${fund.yieldPct.toFixed(2)}%/yr trailing (${fund.windowStart} → ${fund.windowEnd})`;
    console.log(`safe-harbors: ${fund.symbol.padEnd(4)} ${summary}`);
  }
  console.log(`safe-harbors: wrote ${outPath}`);
}

main().catch((err) => {
  console.error(
    "safe-harbors: failed —",
    err instanceof Error ? err.message : err,
  );
  process.exit(1);
});
