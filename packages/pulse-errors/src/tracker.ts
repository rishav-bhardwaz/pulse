import type {
  Pulse,
  ErrorEvent as PulseErrorEvent,
  PulsePlugin,
} from "@rishav-bhardwaz/pulse-core";
import { Breadcrumbs, type InstrumentOptions, instrument } from "./breadcrumbs.js";
import { fingerprint } from "./fingerprint.js";
import { isExtensionFrame, parseStack } from "./stack.js";

export interface CaptureOptions {
  source?: PulseErrorEvent["source"];
  handled?: boolean;
  componentStack?: string;
}

export interface ErrorsOptions {
  /** Messages (substring or pattern) that are noise, added to the defaults. */
  ignore?: (string | RegExp)[];
  /** One report per fingerprint per window; repeats are counted. Default 10 s. */
  windowMs?: number;
  /** Distinct fingerprints reported per page view. Default 50. */
  maxPerPage?: number;
  breadcrumbs?: InstrumentOptions & { max?: number };
}

/** Browser noise with no user impact or no information. */
export const DEFAULT_IGNORE: (string | RegExp)[] = [
  "ResizeObserver loop",
  /^Script error\.?$/, // cross-origin script without crossorigin=anonymous: no details exist
  "Non-Error promise rejection captured",
  /^AbortError/,
  "The operation was aborted",
  "Load failed", // Safari's fetch abort on navigation
];

interface Pending {
  event: Omit<PulseErrorEvent, "ts" | "pageId" | "route">;
  count: number;
  lastSent: number;
}

/**
 * Captures errors once each, with breadcrumbs, and rate-limits per
 * fingerprint: a render loop throwing 10,000 times becomes a handful of
 * events with counts, not 10,000 events and a blown quota.
 */
export class ErrorTracker {
  readonly breadcrumbs: Breadcrumbs;
  readonly #pulse: Pulse;
  readonly #ignore: (string | RegExp)[];
  readonly #windowMs: number;
  readonly #maxPerPage: number;
  readonly #seen = new Map<string, Pending>();
  readonly #reported = new WeakSet<object>();

  constructor(pulse: Pulse, options: ErrorsOptions = {}) {
    this.#pulse = pulse;
    this.#ignore = [...DEFAULT_IGNORE, ...(options.ignore ?? [])];
    this.#windowMs = options.windowMs ?? 10_000;
    this.#maxPerPage = options.maxPerPage ?? 50;
    this.breadcrumbs = new Breadcrumbs(options.breadcrumbs?.max ?? 30);
  }

  capture(error: unknown, options: CaptureOptions = {}): string | null {
    if (error !== null && typeof error === "object") {
      if (this.#reported.has(error)) return null; // e.g. a boundary and window.onerror both saw it
      this.#reported.add(error);
    }
    const { type, message, stack } = describe(error);
    if (this.#ignored(`${type}: ${message}`) || this.#ignored(message)) return null;
    const frames = parseStack(stack);
    if (frames.length > 0 && frames.every(isExtensionFrame)) return null; // a browser extension's bug, not ours
    const fp = fingerprint(type, message, frames);
    const now = Date.now();

    const pending = this.#seen.get(fp);
    if (pending) {
      pending.count += 1;
      if (now - pending.lastSent < this.#windowMs) return fp; // folded into the next report
      this.#send(pending, now);
      return fp;
    }
    if (this.#seen.size >= this.#maxPerPage) return fp;
    const entry: Pending = {
      event: {
        kind: "error",
        fingerprint: fp,
        type,
        message: message.slice(0, 2_000),
        frames,
        source: options.source ?? "manual",
        handled: options.handled ?? options.source === "boundary",
        count: 1,
        breadcrumbs: this.breadcrumbs.snapshot(),
        ...(options.componentStack
          ? { componentStack: options.componentStack.slice(0, 5_000) }
          : {}),
      },
      count: 1,
      lastSent: now,
    };
    this.#seen.set(fp, entry);
    this.#pulse.track({ ...entry.event });
    entry.count = 0;
    return fp;
  }

  /** Report counts still held by rate limiting. Called when the page is hidden. */
  flushCounts(): void {
    const now = Date.now();
    for (const pending of this.#seen.values()) if (pending.count > 0) this.#send(pending, now);
  }

  #send(pending: Pending, now: number): void {
    this.#pulse.track({
      ...pending.event,
      count: pending.count,
      breadcrumbs: this.breadcrumbs.snapshot(),
    });
    pending.count = 0;
    pending.lastSent = now;
  }

  #ignored(text: string): boolean {
    return this.#ignore.some((p) => (typeof p === "string" ? text.includes(p) : p.test(text)));
  }

  /** New page view: per-page limits start over. */
  resetPage(): void {
    this.flushCounts();
    this.#seen.clear();
  }
}

function describe(error: unknown): { type: string; message: string; stack?: string } {
  if (error instanceof Error) {
    const message = error.message || String(error);
    return { type: error.name || "Error", message, ...(error.stack ? { stack: error.stack } : {}) };
  }
  if (typeof error === "string") return { type: "Error", message: error };
  try {
    return { type: "NonError", message: JSON.stringify(error)?.slice(0, 500) ?? String(error) };
  } catch {
    return { type: "NonError", message: String(error) };
  }
}

const trackers = new WeakMap<Pulse, ErrorTracker>();

/** The tracker the errors plugin installed, for boundaries and manual capture. */
export function errorTracker(pulse: Pulse): ErrorTracker | undefined {
  return trackers.get(pulse);
}

/** Report an error you caught yourself. */
export function captureError(
  pulse: Pulse,
  error: unknown,
  options: CaptureOptions = {},
): string | null {
  return trackers.get(pulse)?.capture(error, { handled: true, ...options }) ?? null;
}

export function errors(options: ErrorsOptions = {}): PulsePlugin {
  return {
    name: "errors",
    setup(pulse) {
      const tracker = new ErrorTracker(pulse, options);
      trackers.set(pulse, tracker);
      const stopCrumbs = instrument(pulse, tracker.breadcrumbs, options.breadcrumbs);

      const onError = (event: Event) => {
        const e = event as globalThis.ErrorEvent;
        if (!("message" in e) && event.target && event.target !== window) {
          // A resource failed to load (capture phase). Scripts matter: a failed
          // chunk breaks the app; images and fonts usually do not.
          const el = event.target as HTMLScriptElement;
          if (el.tagName === "SCRIPT")
            tracker.capture(new Error(`Failed to load script ${el.src}`), {
              source: "window",
              handled: false,
            });
          return;
        }
        tracker.capture(e.error ?? e.message, { source: "window", handled: false });
      };
      const onRejection = (event: Event) => {
        tracker.capture((event as PromiseRejectionEvent).reason, {
          source: "promise",
          handled: false,
        });
      };
      const onHidden = () => {
        if (document.visibilityState === "hidden") tracker.flushCounts();
      };
      addEventListener("error", onError, true);
      addEventListener("unhandledrejection", onRejection);
      document.addEventListener("visibilitychange", onHidden);
      const offNav = pulse.onNavigate(() => tracker.resetPage());

      return () => {
        removeEventListener("error", onError, true);
        removeEventListener("unhandledrejection", onRejection);
        document.removeEventListener("visibilitychange", onHidden);
        offNav();
        stopCrumbs();
        trackers.delete(pulse);
      };
    },
  };
}
