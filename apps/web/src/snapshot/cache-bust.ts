/**
 * GitHub Pages serves the committed JSON artifacts with
 * Cache-Control: max-age=600, so after a refresh+deploy a plain reload
 * can keep showing the previous deploy's data for up to ~10 minutes.
 *
 * Two-tier scheme (spec: market-regime.md "Freshness & caching"):
 * without `version`, stamps the clock — a unique URL every load, never
 * cacheable (used for the tiny manifest, and as the fallback when no
 * manifest exists). With `version` — the manifest's deploy stamp — the
 * URL is stable between deploys, so the browser cache can serve the
 * multi-MB artifacts, yet changes the moment a new deploy lands.
 */
export function cacheBust(url: string, version?: string): string {
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}v=${version ?? Date.now()}`;
}
