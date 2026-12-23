import type { MarketRegimeArtifact } from "@stockrank/core";
import { MARKET_REGIME_SCHEMA_VERSION } from "@stockrank/core";
import { cacheBust } from "./cache-bust.js";

/**
 * Loads the market-regime sidecar written by the ingest side
 * (packages/data/src/market-regime). Returns null on any failure —
 * missing file, malformed JSON, unsupported schema, network error —
 * and the Market screen renders a plain "data not available" message
 * instead of a signal (same contract as the fv-trend loader).
 */

const REGIME_URL = `${import.meta.env.BASE_URL}data/market-regime.json`;

export async function loadMarketRegime(
  fetchImpl: typeof fetch = fetch,
  version?: string,
): Promise<MarketRegimeArtifact | null> {
  try {
    const response = await fetchImpl(cacheBust(REGIME_URL, version));
    if (!response.ok) return null;
    const body = (await response.json()) as MarketRegimeArtifact;
    if (body.schemaVersion !== MARKET_REGIME_SCHEMA_VERSION) return null;
    return body;
  } catch {
    return null;
  }
}
