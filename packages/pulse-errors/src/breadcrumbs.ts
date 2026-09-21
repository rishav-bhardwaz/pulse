import type { Breadcrumb, Pulse } from "@rishav-bhardwaz/pulse-core";

/** A ring buffer of what happened before an error. */
export class Breadcrumbs {
  #items: Breadcrumb[] = [];
  constructor(private readonly max = 30) {}

  add(crumb: Omit<Breadcrumb, "ts"> & { ts?: number }): void {
    this.#items.push({ ts: Date.now(), ...crumb, message: crumb.message.slice(0, 300) });
    if (this.#items.length > this.max) this.#items.shift();
  }

  snapshot(): Breadcrumb[] {
    return [...this.#items];
  }
}

/**
 * Describe an element without its text: tag, id and a couple of classes.
 * Text content is where names, emails and amounts live.
 */
export function describeElement(el: Element | null): string {
  if (!el) return "?";
  const target = el.closest("button, a, input, select, textarea, [role], [data-pulse]") ?? el;
  const label = target.getAttribute("data-pulse");
  if (label) return `[data-pulse=${label.slice(0, 60)}]`;
  const id = target.id ? `#${target.id}` : "";
  const classes = [...target.classList]
    .slice(0, 2)
    .map((c) => `.${c}`)
    .join("");
  return `${target.tagName.toLowerCase()}${id}${classes}`.slice(0, 120);
}

function sanitize(url: string): string {
  try {
    const u = new URL(url, location.href);
    return (u.origin === location.origin ? u.pathname : `${u.origin}${u.pathname}`).slice(0, 200);
  } catch {
    return url.slice(0, 200);
  }
}

export interface InstrumentOptions {
  clicks?: boolean;
  navigation?: boolean;
  fetch?: boolean;
  console?: boolean;
}

/** Record clicks, navigations, fetches and console errors. Returns an undo. */
export function instrument(
  pulse: Pulse,
  crumbs: Breadcrumbs,
  options: InstrumentOptions = {},
): () => void {
  const undo: (() => void)[] = [];

  if (options.clicks !== false && typeof document !== "undefined") {
    const onClick = (e: Event) =>
      crumbs.add({ type: "click", message: describeElement(e.target as Element | null) });
    document.addEventListener("click", onClick, { capture: true, passive: true });
    undo.push(() => document.removeEventListener("click", onClick, { capture: true }));
  }

  if (options.navigation !== false) {
    undo.push(
      pulse.onNavigate((page, previous) =>
        crumbs.add({ type: "navigation", message: `${previous.route} → ${page.route}` }),
      ),
    );
  }

  if (options.fetch !== false && typeof globalThis.fetch === "function") {
    const original = globalThis.fetch;
    const wrapped = async (input: RequestInfo | URL, init?: RequestInit) => {
      const started = performance.now();
      const method = (
        init?.method ?? (input instanceof Request ? input.method : "GET")
      ).toUpperCase();
      const url = sanitize(input instanceof Request ? input.url : String(input));
      try {
        const response = await original(input, init);
        crumbs.add({
          type: "fetch",
          message: `${method} ${url} ${response.status}`,
          data: { status: response.status, ms: Math.round(performance.now() - started) },
        });
        return response;
      } catch (error) {
        crumbs.add({
          type: "fetch",
          message: `${method} ${url} failed`,
          data: { ms: Math.round(performance.now() - started) },
        });
        throw error;
      }
    };
    globalThis.fetch = Object.assign(wrapped, original) as typeof fetch;
    undo.push(() => {
      if (globalThis.fetch === wrapped) globalThis.fetch = original;
    });
  }

  if (options.console !== false) {
    for (const level of ["error", "warn"] as const) {
      const original = console[level];
      console[level] = (...args: unknown[]) => {
        crumbs.add({ type: "console", message: `${level}: ${args.map(String).join(" ")}` });
        original.apply(console, args);
      };
      undo.push(() => {
        console[level] = original;
      });
    }
  }
  return () => {
    for (const u of undo.reverse()) u();
  };
}
