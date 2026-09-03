import { randomId } from "./ids.js";

const KEY = "pulse:session";

/**
 * A tab-scoped session that ends after `idleMs` without activity. Stored in
 * sessionStorage so reloads keep it; falls back to memory where storage
 * throws (some private modes, sandboxed iframes).
 */
export class Session {
  #id: string;
  #seen: number;
  #memory = false;

  constructor(
    private readonly storage: Storage | undefined,
    private readonly now: () => number,
    private readonly idleMs = 30 * 60_000,
  ) {
    const saved = this.#read();
    const t = now();
    if (saved && t - saved.seen < idleMs) {
      this.#id = saved.id;
    } else {
      this.#id = randomId();
    }
    this.#seen = t;
    this.#write();
  }

  /** The current id, rotated first if the session went idle. */
  get id(): string {
    const t = this.now();
    if (t - this.#seen >= this.idleMs) this.#id = randomId();
    this.#seen = t;
    this.#write();
    return this.#id;
  }

  #read(): { id: string; seen: number } | null {
    try {
      const raw = this.storage?.getItem(KEY);
      const parsed = raw ? (JSON.parse(raw) as { id?: unknown; seen?: unknown }) : null;
      return parsed && typeof parsed.id === "string" && typeof parsed.seen === "number"
        ? { id: parsed.id, seen: parsed.seen }
        : null;
    } catch {
      this.#memory = true;
      return null;
    }
  }

  #write(): void {
    if (this.#memory || !this.storage) return;
    try {
      this.storage.setItem(KEY, JSON.stringify({ id: this.#id, seen: this.#seen }));
    } catch {
      this.#memory = true;
    }
  }
}
