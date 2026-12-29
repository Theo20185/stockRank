/**
 * Standalone market-regime fetch CLI. Pulls ~500 calendar days of
 * ^GSPC daily closes + the latest quote from Yahoo and writes
 * public/data/market-regime.json for the web app's Market tab.
 * scripts/refresh.ts runs this as a best-effort step each refresh;
 * it is also safe to run ad hoc.
 *
 * Usage:
 *   npm run market-regime
 *   npm run market-regime -- --out path/to/market-regime.json
 */

import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { computeMarketRegime } from "@stockrank/core";
import {
  fetchMarketRegimeArtifact,
  writeMarketRegimeArtifact,
} from "./fetch-core.js";

function repoRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
}

function parseOutPath(argv: string[]): string {
  const defaultOut = resolve(repoRoot(), "public/data/market-regime.json");
  const idx = argv.indexOf("--out");
  if (idx === -1) return defaultOut;
  const value = argv[idx + 1];
  if (!value) throw new Error("--out requires a path");
  return resolve(value);
}

async function main(): Promise<void> {
  const outPath = parseOutPath(process.argv.slice(2));
  const artifact = await fetchMarketRegimeArtifact();
  writeMarketRegimeArtifact(artifact, outPath);

  const signal = computeMarketRegime(artifact.closes);
  const summary =
    signal.state === "insufficient-data"
      ? `insufficient data (${signal.completedCloses}/${signal.required} closes)`
      : `${signal.state} — last close ${signal.lastClose.toFixed(2)} (${signal.lastCloseDate}) ` +
        `vs 200d avg ${signal.movingAverage.toFixed(2)} (${signal.distancePct.toFixed(2)}%), ` +
        `next-close band: enter >${signal.entryClose.toFixed(2)} / exit <${signal.exitClose.toFixed(2)}`;
  console.log(
    `market-regime: ${artifact.symbol} ${artifact.closes.length} closes, ${summary}`,
  );
  console.log(`market-regime: wrote ${outPath}`);
}

main().catch((err) => {
  console.error(
    "market-regime: failed —",
    err instanceof Error ? err.message : err,
  );
  process.exit(1);
});
