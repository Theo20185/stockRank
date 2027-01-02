import type { SafeHarborsArtifact } from "@stockrank/core";
import { SAFE_HARBORS_SCHEMA_VERSION } from "@stockrank/core";
import { cacheBust } from "./cache-bust.js";

/**
 * Loads the safe-harbors sidecar written by the ingest side
 * (packages/data/src/safe-harbors). Returns null on any failure —
 * missing file, malformed JSON, unsupported schema, network error —
 * and the Market screen's harbor table renders its static fund list
 * with em-dash yields (same contract as the market-regime loader).
 */

const HARBORS_URL = `${import.meta.env.BASE_URL}data/safe-harbors.json`;

export async function loadSafeHarbors(
  fetchImpl: typeof fetch = fetch,
  version?: string,
): Promise<SafeHarborsArtifact | null> {
  try {
    const response = await fetchImpl(cacheBust(HARBORS_URL, version));
    if (!response.ok) return null;
    const body = (await response.json()) as SafeHarborsArtifact;
    if (body.schemaVersion !== SAFE_HARBORS_SCHEMA_VERSION) return null;
    return body;
  } catch {
    return null;
  }
}
