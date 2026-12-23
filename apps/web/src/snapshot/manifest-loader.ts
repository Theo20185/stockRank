import { cacheBust } from "./cache-bust.js";

/**
 * Loads the deploy-stamped artifact manifest written by
 * scripts/write-manifest.ts as the last data stage of a refresh. The
 * manifest itself is fetched with a per-load buster (it's a few
 * hundred bytes); its `version` then keys the big artifact URLs so
 * browsers can cache those between deploys.
 *
 * Returns null on any failure — missing file (dev server before a
 * refresh, deploys predating the manifest), malformed JSON,
 * unsupported schema, network error — and callers fall back to
 * per-load cache busting, which is always fresh, just never cached.
 */

const MANIFEST_URL = `${import.meta.env.BASE_URL}data/manifest.json`;

export async function loadArtifactVersion(
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  try {
    const response = await fetchImpl(cacheBust(MANIFEST_URL));
    if (!response.ok) return null;
    const body = (await response.json()) as {
      schemaVersion?: unknown;
      version?: unknown;
    };
    if (body.schemaVersion !== 1) return null;
    return typeof body.version === "string" && body.version !== ""
      ? body.version
      : null;
  } catch {
    return null;
  }
}
