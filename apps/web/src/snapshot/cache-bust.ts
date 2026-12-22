/**
 * GitHub Pages serves the committed JSON artifacts with
 * Cache-Control: max-age=600, so after a refresh+deploy a plain reload
 * can keep showing the previous deploy's data for up to ~10 minutes.
 * Stamping each load with a unique query param makes the URL distinct,
 * which bypasses both the browser cache and the Pages CDN cache.
 */
export function cacheBust(url: string): string {
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}v=${Date.now()}`;
}
