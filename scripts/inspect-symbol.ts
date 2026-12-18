#!/usr/bin/env tsx
/**
 * One-shot stock inspector. Pulls together everything we know about a
 * symbol from the snapshot (ranking + fair value).
 *
 * Usage: npx tsx scripts/inspect-symbol.ts SYMBOL
 */

import { readFileSync } from "node:fs";
import type { Snapshot } from "@stockrank/core";
import { bucketRows, fairValueFor, rank } from "@stockrank/ranking";

const symbol = (process.argv[2] ?? "").toUpperCase();
if (!symbol) {
  console.error("usage: inspect-symbol SYMBOL");
  process.exit(1);
}

const snapshot = JSON.parse(
  readFileSync("public/data/snapshot-latest.json", "utf8"),
) as Snapshot;

const company = snapshot.companies.find((c) => c.symbol === symbol);
if (!company) {
  console.error(`${symbol} not in snapshot`);
  process.exit(1);
}

const ranked = rank({
  companies: snapshot.companies,
  snapshotDate: snapshot.snapshotDate,
});
for (const r of ranked.rows) {
  const c = snapshot.companies.find((x) => x.symbol === r.symbol);
  if (c) r.fairValue = fairValueFor(c, snapshot.companies);
}
const buckets = bucketRows(ranked.rows);
const row = ranked.rows.find((r) => r.symbol === symbol);
if (!row) {
  console.error(`${symbol} not in ranked rows (failed the quality floor — see Avoid)`);
  process.exit(0);
}

const bucket = buckets.ranked.includes(row)
  ? "ranked"
  : buckets.watch.includes(row)
    ? "watch"
    : "excluded";

console.log(`=== ${symbol} (${company.name}) ===`);
console.log(`industry: ${company.industry} / ${company.sector}`);
console.log(`bucket:   ${bucket}`);
console.log(
  `rank:     industry #${row.industryRank} · universe #${row.universeRank}`,
);
console.log(`composite: ${row.composite.toFixed(2)}`);
console.log(`negativeEquity: ${row.negativeEquity}`);
console.log();

console.log("Category scores:");
for (const [k, v] of Object.entries(row.categoryScores)) {
  console.log(`  ${k.padEnd(20)} ${v === null ? "—" : v.toFixed(1)}`);
}

const fv = row.fairValue;
if (fv?.range) {
  console.log("\nFair value:");
  console.log(`  range:    $${fv.range.p25.toFixed(2)} / $${fv.range.median.toFixed(2)} / $${fv.range.p75.toFixed(2)}  (p25/median/p75)`);
  console.log(`  current:  $${fv.current.toFixed(2)}`);
  console.log(`  upside p25:    ${fv.upsideToP25Pct?.toFixed(1)}%`);
  console.log(`  upside median: ${fv.upsideToMedianPct?.toFixed(1)}%`);
  console.log(`  confidence:    ${fv.confidence} (${fv.peerSet} peers, ${fv.peerCount})`);
  console.log(`  ttmTreatment:  ${fv.ttmTreatment}`);
}
