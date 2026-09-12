/**
 * Origin and path only: query strings and fragments carry tokens, emails and
 * ids, and make URLs useless for grouping anyway.
 */
export function sanitizeUrl(url: string | undefined, max = 300): string | null {
  if (!url) return null;
  try {
    const u = new URL(url, typeof location === "undefined" ? "http://localhost" : location.href);
    if (u.protocol === "data:" || u.protocol === "blob:") return `${u.protocol}…`;
    return `${u.origin}${u.pathname}`.slice(0, max);
  } catch {
    return url.slice(0, max);
  }
}

export function round(n: number | undefined | null): number | null {
  return typeof n === "number" && Number.isFinite(n) ? Math.round(n * 10) / 10 : null;
}
