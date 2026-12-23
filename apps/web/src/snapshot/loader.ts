import type { Snapshot } from "@stockrank/core";
import { cacheBust } from "./cache-bust.js";

const SNAPSHOT_URL = `${import.meta.env.BASE_URL}data/snapshot-latest.json`;

export async function loadSnapshot(
  fetchImpl: typeof fetch = fetch,
  version?: string,
): Promise<Snapshot> {
  const response = await fetchImpl(cacheBust(SNAPSHOT_URL, version));
  if (!response.ok) {
    throw new Error(
      `Failed to load snapshot: HTTP ${response.status} from ${SNAPSHOT_URL}`,
    );
  }
  const body = (await response.json()) as Snapshot;
  if (body.schemaVersion !== 1) {
    throw new Error(
      `Unsupported snapshot schemaVersion: ${body.schemaVersion}`,
    );
  }
  return body;
}
