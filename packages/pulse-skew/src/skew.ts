import type { Pulse, PulsePlugin, SkewEvent } from "@rishav-bhardwaz/pulse-core";
import { isChunkLoadError } from "./chunk-errors.js";
import { ReloadGuard } from "./guard.js";

export const DEPLOYMENT_HEADER = "x-deployment-id";

export interface SkewOptions {
  /** The deployment this page was built by: a build id, commit sha or platform deployment id. */
  deployment: string;
  /** GET endpoint returning `{ "deployment": "..." }`. Checked when the tab becomes visible and on an interval. */
  versionUrl?: string;
  /** Default 5 minutes. 0 disables polling (visibility checks still run). */
  pollIntervalMs?: number;
  /** Response header carrying the server's deployment id. Checked on same-origin fetches. */
  header?: string | false;
  /**
   * What to do once a newer deployment is known:
   * - "navigation" (default): turn the next in-app navigation into a full page load
   * - "immediate": reload now (for kiosks, dashboards on a wall)
   * - "never": only report and call onStale
   */
  reload?: "navigation" | "immediate" | "never";
  onStale?: (info: { from: string; to: string; source: string }) => void;
  /** For tests. */
  location?: Pick<Location, "reload" | "assign" | "origin" | "href">;
  fetch?: typeof fetch;
  storage?: Storage;
}

export interface SkewState {
  readonly current: string;
  readonly latest: string | null;
  readonly stale: boolean;
}

const states = new WeakMap<Pulse, SkewState>();
export const skewState = (pulse: Pulse): SkewState | undefined => states.get(pulse);

/**
 * Keeps long-lived tabs on a working build. A tab that has not reloaded since
 * the last deploy still runs the old JavaScript: its lazy chunks are gone
 * from the CDN and its API calls may no longer match the server. Detect it
 * early (version polling, a response header), recover at a moment the user
 * will not notice (the next navigation), and recover at once when a chunk
 * has already failed to load.
 */
export function skew(options: SkewOptions): PulsePlugin {
  return {
    name: "skew",
    setup(pulse) {
      const loc = options.location ?? location;
      const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
      const guard = new ReloadGuard(options.storage ?? safeStorage());
      const mode = options.reload ?? "navigation";
      const header = options.header === false ? null : (options.header ?? DEPLOYMENT_HEADER);
      const state = { current: options.deployment, latest: null as string | null, stale: false };
      states.set(pulse, state);
      const undo: (() => void)[] = [];

      const report = (action: SkewEvent["action"], detail?: string) =>
        pulse.track({
          kind: "skew",
          action,
          from: state.current,
          ...(state.latest ? { to: state.latest } : {}),
          ...(detail ? { detail: detail.slice(0, 1_000) } : {}),
        });

      const reload = (why: string, to?: string) => {
        if (!guard.allow(to ?? state.latest ?? "unknown")) {
          report("reload_suppressed", why);
          return false;
        }
        report("reload", why);
        void pulse.flush({ unloading: true });
        return true;
      };

      const seen = (deployment: string | null | undefined, source: string) => {
        if (!deployment || deployment === state.current || deployment === state.latest) return;
        state.latest = deployment;
        state.stale = true;
        report("detected", source);
        options.onStale?.({ from: state.current, to: deployment, source });
        if (mode === "immediate" && reload(`immediate after ${source}`)) loc.reload();
      };

      // 1. A header on our own API responses: free, and the earliest signal.
      if (header) {
        const original = globalThis.fetch;
        const wrapped = async (input: RequestInfo | URL, init?: RequestInit) => {
          const response = await original(input, init);
          try {
            const url = new URL(input instanceof Request ? input.url : String(input), loc.href);
            if (url.origin === loc.origin) seen(response.headers.get(header), "header");
          } catch {
            // not a URL we can judge
          }
          return response;
        };
        globalThis.fetch = Object.assign(wrapped, original) as typeof fetch;
        undo.push(() => {
          if (globalThis.fetch === wrapped) globalThis.fetch = original;
        });
      }

      // 2. Ask the server, when the tab comes back and now and then.
      if (options.versionUrl) {
        const url = options.versionUrl;
        let inFlight = false;
        const check = async () => {
          if (inFlight || state.stale) return;
          inFlight = true;
          try {
            const response = await doFetch(url, { cache: "no-store", credentials: "omit" });
            if (response.ok)
              seen(((await response.json()) as { deployment?: string }).deployment, "poll");
          } catch {
            // offline or the endpoint is down: try again later
          } finally {
            inFlight = false;
          }
        };
        const onVisible = () => {
          if (document.visibilityState === "visible") void check();
        };
        document.addEventListener("visibilitychange", onVisible);
        undo.push(() => document.removeEventListener("visibilitychange", onVisible));
        const every = options.pollIntervalMs ?? 5 * 60_000;
        if (every > 0) {
          // Jitter, so a fleet of tabs opened by one announcement does not poll in step.
          const timer = setInterval(
            () => void check(),
            every + Math.floor(Math.random() * every * 0.2),
          );
          undo.push(() => clearInterval(timer));
        }
      }

      // 3. A chunk failed to load: the app is already broken, recover now.
      let recovering = false;
      const onChunkError = (error: unknown, event?: Event) => {
        if (recovering || !isChunkLoadError(error)) return;
        report("chunk_error", String((error as { message?: string }).message ?? error));
        if (
          mode !== "never" &&
          reload("chunk load error", state.latest ?? `after:${state.current}`)
        ) {
          recovering = true; // one failure reaches us by several routes; act once
          event?.preventDefault();
          loc.reload();
        }
      };
      // React.lazy failures are caught by error boundaries and never reach
      // window; they do reach pulse as error events (via pulse-errors).
      undo.push(
        pulse.subscribe((e) => {
          if (e.kind === "error") onChunkError({ name: e.type, message: e.message });
        }),
      );
      const onRejection = (e: Event) => onChunkError((e as PromiseRejectionEvent).reason, e);
      const onError = (e: Event) =>
        onChunkError((e as ErrorEvent).error ?? (e as ErrorEvent).message, e);
      // Vite fires this for failed dynamic imports and lets us take over.
      const onVitePreload = (e: Event) =>
        onChunkError((e as Event & { payload?: unknown }).payload ?? "Unable to preload CSS", e);
      addEventListener("unhandledrejection", onRejection);
      addEventListener("error", onError);
      addEventListener("vite:preloadError", onVitePreload);
      undo.push(() => {
        removeEventListener("unhandledrejection", onRejection);
        removeEventListener("error", onError);
        removeEventListener("vite:preloadError", onVitePreload);
      });

      // Recovery on navigation: a full page load is just a slower navigation.
      if (mode === "navigation") {
        const onClick = (e: MouseEvent) => {
          if (
            !state.stale ||
            e.defaultPrevented ||
            e.button !== 0 ||
            e.metaKey ||
            e.ctrlKey ||
            e.shiftKey ||
            e.altKey
          )
            return;
          const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
          if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
          const url = new URL(a.href, loc.href);
          if (url.origin !== loc.origin) return;
          if (!reload("navigation")) return;
          e.preventDefault();
          e.stopImmediatePropagation(); // before the router's own listener
          loc.assign(url.href);
        };
        document.addEventListener("click", onClick, { capture: true });
        // Navigations without a link (router.push after a form): reload at the new URL.
        const offNav = pulse.onNavigate(() => {
          if (state.stale && reload("navigation")) loc.reload();
        });
        undo.push(() => {
          document.removeEventListener("click", onClick, { capture: true });
          offNav();
        });
      }

      return () => {
        for (const u of undo.reverse()) u();
        states.delete(pulse);
      };
    },
  };
}

/** Server side: the version endpoint the client polls. */
export function versionHandler(deployment: string): (request: Request) => Response {
  return () =>
    new Response(JSON.stringify({ deployment }), {
      headers: {
        "content-type": "application/json",
        "cache-control": "no-store",
        [DEPLOYMENT_HEADER]: deployment,
      },
    });
}

function safeStorage(): Storage | undefined {
  try {
    return sessionStorage;
  } catch {
    return undefined;
  }
}
