const KEY = "pulse:flag-overrides";

/**
 * QA overrides: `?pulse-flags=newCheckout:on,banner:off` sets them for the
 * tab (kept across navigations in sessionStorage); `?pulse-flags=` clears.
 */
export function readOverrides(url: string, storage: Storage | undefined): Record<string, string> {
  let stored: Record<string, string> = {};
  try {
    stored = JSON.parse(storage?.getItem(KEY) ?? "{}") as Record<string, string>;
  } catch {
    stored = {};
  }
  let param: string | null = null;
  try {
    param = new URL(url).searchParams.get("pulse-flags");
  } catch {
    // keep stored overrides
  }
  if (param === null) return stored;
  const next: Record<string, string> = {};
  for (const pair of param.split(",")) {
    const [flag, variant] = pair.split(":").map((s) => s.trim());
    if (flag && variant) next[flag] = variant;
  }
  try {
    if (Object.keys(next).length) storage?.setItem(KEY, JSON.stringify(next));
    else storage?.removeItem(KEY);
  } catch {
    // storage unavailable: overrides last for this page only
  }
  return next;
}
