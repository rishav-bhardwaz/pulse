/**
 * Token buckets per key (usually the client IP), in memory, with a bounded
 * number of keys. Per instance - good enough to stop one noisy client;
 * global limits belong at the edge.
 */
export class RateLimiter {
  readonly #buckets = new Map<string, { tokens: number; at: number }>();

  constructor(
    private readonly perMinute: number,
    private readonly burst = perMinute,
    private readonly maxKeys = 10_000,
    private readonly now: () => number = Date.now,
  ) {}

  take(key: string): boolean {
    const t = this.now();
    let b = this.#buckets.get(key);
    if (b) {
      this.#buckets.delete(key); // re-insert: Map order doubles as LRU order
      b.tokens = Math.min(this.burst, b.tokens + ((t - b.at) / 60_000) * this.perMinute);
      b.at = t;
    } else {
      b = { tokens: this.burst, at: t };
      if (this.#buckets.size >= this.maxKeys)
        this.#buckets.delete(this.#buckets.keys().next().value!);
    }
    this.#buckets.set(key, b);
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  }
}
