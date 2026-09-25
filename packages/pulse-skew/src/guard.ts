const KEY = "pulse:skew-reload";

/**
 * Reload at most once per target deployment per window. Without this, a
 * deploy whose chunks are themselves broken (or a CDN serving stale HTML)
 * turns recovery into an infinite reload loop.
 */
export class ReloadGuard {
  constructor(
    private readonly storage: Storage | undefined,
    private readonly windowMs = 10 * 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  allow(target: string): boolean {
    try {
      const raw = this.storage?.getItem(KEY);
      const last = raw ? (JSON.parse(raw) as { target: string; at: number }) : null;
      if (last && last.target === target && this.now() - last.at < this.windowMs) return false;
      this.storage?.setItem(KEY, JSON.stringify({ target, at: this.now() }));
      return true;
    } catch {
      return true; // storage unavailable: one reload is still better than a broken page
    }
  }
}
