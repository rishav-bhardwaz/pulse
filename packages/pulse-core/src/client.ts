import type { Batch, EventInput, EventKind, PulseEvent } from "./events.js";
import { hash01, randomId } from "./ids.js";
import { Session } from "./session.js";
import { beaconTransport, byteLength, KEEPALIVE_LIMIT, type Transport } from "./transport.js";

export interface PulsePlugin {
  name: string;
  /** Called once; may return a teardown. */
  setup(pulse: Pulse): undefined | (() => void);
}

export interface PulseOptions {
  app: string;
  release: string;
  /** Collector URL. Or pass `transport`. */
  endpoint?: string;
  transport?: Transport;
  deployment?: string;
  /**
   * Fraction of sessions that report, per kind or for all. Sampling is by
   * session hash, so a session sampled at 10% for vitals is also in the 100%
   * for errors - sampled sessions are complete, not random fragments.
   */
  sampleRate?: number | Partial<Record<EventKind, number>>;
  flushIntervalMs?: number;
  maxBatchEvents?: number;
  maxBatchBytes?: number;
  /** Events held while the collector is unreachable; the oldest are dropped past it. */
  maxQueue?: number;
  /** Scrub or drop an event before it is queued. */
  beforeSend?: (event: PulseEvent) => PulseEvent | null;
  /** Current route template. Default: the pathname. Prefer `pulse.navigate(template)`. */
  route?: string;
  plugins?: PulsePlugin[];
  storage?: Storage;
  now?: () => number;
  debug?: boolean;
}

type Listener = (event: PulseEvent) => void;
/** A page view: the route and its id, and the URL path it was entered at. */
export interface PageView {
  route: string;
  pageId: string;
  path: string;
}
type NavigateListener = (page: PageView, previous: PageView) => void;

/**
 * Collects events from plugins and ships them in batches: on an interval,
 * when a batch fills, and - reliably - when the page is hidden.
 */
export class Pulse {
  readonly app: string;
  readonly release: string;
  readonly deployment: string | undefined;
  #session: Session;
  #transport: Transport;
  #rates: Partial<Record<EventKind, number>> & { default: number };
  #queue: PulseEvent[] = [];
  #dropped = 0;
  #pageId = randomId();
  #route: string;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #backoffMs = 0;
  #sending: Promise<void> | null = null;
  #teardowns: (() => void)[] = [];
  #listeners = new Set<Listener>();
  #navListeners = new Set<NavigateListener>();
  #destroyed = false;
  readonly #o: Required<
    Pick<PulseOptions, "flushIntervalMs" | "maxBatchEvents" | "maxBatchBytes" | "maxQueue">
  > &
    PulseOptions;
  readonly #now: () => number;

  constructor(options: PulseOptions) {
    this.#o = {
      flushIntervalMs: 5_000,
      maxBatchEvents: 50,
      maxBatchBytes: KEEPALIVE_LIMIT,
      maxQueue: 500,
      ...options,
    };
    if (!options.transport && !options.endpoint)
      throw new TypeError("pulse: pass endpoint or transport");
    this.app = options.app;
    this.release = options.release;
    this.deployment = options.deployment;
    this.#now = options.now ?? Date.now;
    this.#transport = options.transport ?? beaconTransport(options.endpoint!);
    this.#session = new Session(options.storage ?? safeSessionStorage(), this.#now);
    const rate = options.sampleRate ?? 1;
    this.#rates = typeof rate === "number" ? { default: rate } : { default: 1, ...rate };
    this.#route = options.route ?? (typeof location !== "undefined" ? location.pathname : "/");

    if (typeof document !== "undefined") {
      const onHidden = () => {
        if (document.visibilityState === "hidden") void this.flush({ unloading: true });
      };
      const onPageHide = () => void this.flush({ unloading: true });
      document.addEventListener("visibilitychange", onHidden);
      // pagehide, not unload/beforeunload: those disable the back/forward cache.
      addEventListener("pagehide", onPageHide);
      this.#teardowns.push(() => {
        document.removeEventListener("visibilitychange", onHidden);
        removeEventListener("pagehide", onPageHide);
      });
    }
    for (const plugin of options.plugins ?? []) this.use(plugin);
  }

  get session(): string {
    return this.#session.id;
  }
  get pageId(): string {
    return this.#pageId;
  }
  get route(): string {
    return this.#route;
  }
  /** Events waiting to be sent. */
  get pending(): number {
    return this.#queue.length;
  }

  use(plugin: PulsePlugin): this {
    try {
      const teardown = plugin.setup(this);
      if (teardown) this.#teardowns.push(teardown);
    } catch (error) {
      this.#log(`plugin ${plugin.name} failed to start`, error);
    }
    return this;
  }

  /** Is this session sampled for this kind of event? */
  sampled(kind: EventKind): boolean {
    return hash01(this.#session.id) < (this.#rates[kind] ?? this.#rates.default);
  }

  /** A soft navigation: new page view, new route template. */
  navigate(route: string): void {
    if (route === this.#route) return;
    const previous = this.page;
    this.#route = route;
    this.#pageId = randomId();
    const page = this.page;
    for (const listener of this.#navListeners) listener(page, previous);
  }

  /** The current page view. */
  get page(): PageView {
    return { route: this.#route, pageId: this.#pageId, path: currentPath() };
  }

  /** Called on every soft navigation, after the new page view starts. */
  onNavigate(listener: NavigateListener): () => void {
    this.#navListeners.add(listener);
    return () => this.#navListeners.delete(listener);
  }

  /** Observe events as they are tracked (after sampling and beforeSend). */
  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  track(input: EventInput): void {
    if (this.#destroyed || !this.sampled(input.kind)) return;
    let event = {
      ts: this.#now(),
      pageId: this.#pageId,
      route: this.#route,
      ...input,
    } as PulseEvent;
    if (this.#o.beforeSend) {
      try {
        const kept = this.#o.beforeSend(event);
        if (!kept) return;
        event = kept;
      } catch (error) {
        this.#log("beforeSend threw; event dropped", error);
        return;
      }
    }
    this.#queue.push(event);
    if (this.#queue.length > this.#o.maxQueue) {
      this.#queue.splice(0, this.#queue.length - this.#o.maxQueue);
      this.#dropped += 1;
    }
    for (const listener of this.#listeners) listener(event);
    if (this.#queue.length >= this.#o.maxBatchEvents) void this.flush();
    else this.#schedule();
  }

  /** Send everything queued. While unloading, sends synchronously via beacon. */
  async flush(options: { unloading?: boolean } = {}): Promise<void> {
    const unloading = options.unloading ?? false;
    if (this.#sending && !unloading) return this.#sending;
    const run = this.#drain(unloading);
    if (!unloading) {
      this.#sending = run.finally(() => {
        this.#sending = null;
      });
      return this.#sending;
    }
    return run;
  }

  async #drain(unloading: boolean): Promise<void> {
    this.#clearTimer();
    while (this.#queue.length > 0) {
      const { body, count } = this.#nextBatch();
      if (count === 0) break;
      const events = this.#queue.splice(0, count);
      const dropped = this.#dropped;
      this.#dropped = 0;
      const ok = await this.#transport.send(body, { unloading });
      if (ok) {
        this.#backoffMs = 0;
        continue;
      }
      if (unloading) {
        this.#dropped += dropped + events.length; // nowhere to retry from
        continue;
      }
      this.#queue.unshift(...events); // keep order; retry later
      this.#dropped += dropped;
      this.#backoffMs = Math.min(
        60_000,
        this.#backoffMs ? this.#backoffMs * 2 : this.#o.flushIntervalMs,
      );
      this.#schedule(this.#backoffMs);
      return;
    }
  }

  /** The largest prefix of the queue that fits the size limits. */
  #nextBatch(): { body: string; count: number } {
    let count = Math.min(this.#queue.length, this.#o.maxBatchEvents);
    while (count > 0) {
      const body = this.#serialize(this.#queue.slice(0, count));
      if (byteLength(body) <= this.#o.maxBatchBytes) return { body, count };
      if (count === 1) {
        // One event too large to ever send: drop it rather than wedge the queue.
        this.#queue.shift();
        this.#dropped += 1;
        count = Math.min(this.#queue.length, this.#o.maxBatchEvents);
        continue;
      }
      count = Math.ceil(count / 2);
    }
    return { body: "", count: 0 };
  }

  #serialize(events: PulseEvent[]): string {
    const batch: Batch = {
      v: 1,
      app: this.app,
      release: this.release,
      session: this.#session.id,
      sentAt: this.#now(),
      events,
      ...(this.deployment ? { deployment: this.deployment } : {}),
      ...(this.#dropped ? { dropped: this.#dropped } : {}),
    };
    return JSON.stringify(batch);
  }

  #schedule(delay = this.#o.flushIntervalMs): void {
    if (this.#timer || this.#destroyed) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      void this.flush();
    }, delay);
  }

  #clearTimer(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }

  /** Flush, stop plugins and listeners. */
  async destroy(): Promise<void> {
    await this.flush();
    this.#destroyed = true;
    this.#clearTimer();
    for (const teardown of this.#teardowns.splice(0).reverse()) teardown();
    this.#listeners.clear();
    this.#navListeners.clear();
  }

  #log(message: string, error?: unknown): void {
    if (this.#o.debug) console.warn(`[pulse] ${message}`, error ?? "");
  }
}

function currentPath(): string {
  return typeof location === "undefined" ? "/" : location.pathname;
}

function safeSessionStorage(): Storage | undefined {
  try {
    return typeof sessionStorage === "undefined" ? undefined : sessionStorage;
  } catch {
    return undefined;
  }
}

export function createPulse(options: PulseOptions): Pulse {
  return new Pulse(options);
}
