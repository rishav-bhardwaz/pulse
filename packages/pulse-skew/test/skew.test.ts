import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Pulse, type ErrorEvent as PulseError, type SkewEvent } from "@rishav-bhardwaz/pulse-core";
import { MemoryTransport } from "@rishav-bhardwaz/pulse-core/testing";
import { isChunkLoadError } from "../src/chunk-errors.ts";
import { ReloadGuard } from "../src/guard.ts";
import { type SkewOptions, skew, skewState, versionHandler } from "../src/skew.ts";

function fakeLocation() {
  const calls: string[] = [];
  return {
    calls,
    location: {
      origin: "https://app.example.test",
      href: "https://app.example.test/orders",
      reload: () => calls.push("reload"),
      assign: (url: string) => calls.push(`assign ${url}`),
    },
  };
}

let pulse: Pulse;
let transport: MemoryTransport;
const skewEvents = () =>
  transport.events.filter((e): e is SkewEvent => e.kind === "skew").map((e) => e.action);

function setup(options: Partial<SkewOptions> = {}) {
  const loc = fakeLocation();
  transport = new MemoryTransport();
  pulse = new Pulse({
    app: "web",
    release: "1",
    transport,
    plugins: [skew({ deployment: "dpl_old", location: loc.location, header: false, ...options })],
  });
  return loc;
}

// Stands in for an SPA router: it handles link clicks itself (bubble phase),
// so the document never really navigates.
const router = (e: Event) => {
  if ((e.target as Element).closest("a")) e.preventDefault();
};
beforeEach(() => {
  sessionStorage.clear();
  document.addEventListener("click", router);
});
afterEach(async () => {
  document.removeEventListener("click", router);
  await pulse.destroy();
});

describe("skew", () => {
  test("a newer deployment from the version endpoint turns the next link click into a full load", async () => {
    const loc = setup({
      versionUrl: "/_pulse/version",
      fetch: (async () => Response.json({ deployment: "dpl_new" })) as unknown as typeof fetch,
    });
    document.body.innerHTML = `<a id="next" href="/orders/42">Order</a><a id="out" href="https://docs.example.org/">Docs</a>`;
    // Before anything is known, links are left to the router.
    document.getElementById("next")!.click();
    expect(loc.calls).toEqual([]);

    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    await Bun.sleep(5);
    expect(skewState(pulse)).toMatchObject({ current: "dpl_old", latest: "dpl_new", stale: true });

    document.getElementById("out")!.click(); // other origins: not ours to change
    document.getElementById("next")!.click();
    expect(loc.calls).toEqual(["assign https://app.example.test/orders/42"]);
    await pulse.flush();
    expect(skewEvents()).toEqual(["detected", "reload"]);
  });

  test("programmatic navigations reload at the new URL", () => {
    const loc = setup();
    const state = skewState(pulse) as { stale: boolean; latest: string | null };
    state.stale = true;
    state.latest = "dpl_new";
    pulse.navigate("/settings");
    expect(loc.calls).toEqual(["reload"]);
  });

  test("the deployment header on same-origin responses is enough to know", async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response("{}", { headers: { "x-deployment-id": "dpl_new" } })) as unknown as typeof fetch;
    try {
      const stale: string[] = [];
      setup({
        header: "x-deployment-id",
        onStale: (i) => stale.push(`${i.from}->${i.to} via ${i.source}`),
      });
      await fetch("https://app.example.test/api/cart");
      expect(stale).toEqual(["dpl_old->dpl_new via header"]);
    } finally {
      await pulse.destroy();
      globalThis.fetch = realFetch;
    }
  });

  test("a chunk load error reloads at once - but only once per target", async () => {
    const loc = setup();
    const chunkError = () => {
      const e = new Event("unhandledrejection", { cancelable: true }) as Event & {
        reason: unknown;
      };
      e.reason = Object.assign(new Error("Loading chunk 812 failed. (error: https://cdn/812.js)"), {
        name: "ChunkLoadError",
      });
      dispatchEvent(e);
    };
    chunkError();
    chunkError(); // the same failure seen twice on one page: one recovery
    expect(loc.calls).toEqual(["reload"]);
    await pulse.flush();
    expect(skewEvents()).toEqual(["chunk_error", "reload"]);

    // The reloaded page fails the same way (say the new build is broken): no loop.
    await pulse.destroy();
    const after = setup();
    chunkError();
    expect(after.calls).toEqual([]);
    await pulse.flush();
    expect(skewEvents()).toEqual(["chunk_error", "reload_suppressed"]);
  });

  test("Vite's preload error is taken over", () => {
    const loc = setup();
    const e = new Event("vite:preloadError", { cancelable: true }) as Event & { payload: unknown };
    e.payload = new TypeError(
      "Failed to fetch dynamically imported module: https://app/assets/Settings-3a1b.js",
    );
    dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(loc.calls).toEqual(["reload"]);
  });

  test("reload: never only reports", async () => {
    const loc = setup({ reload: "never" });
    const state = skewState(pulse) as { stale: boolean };
    state.stale = true;
    pulse.navigate("/x");
    const e = new Event("unhandledrejection") as Event & { reason: unknown };
    e.reason = new TypeError("Importing a module script failed.");
    dispatchEvent(e);
    expect(loc.calls).toEqual([]);
    await pulse.flush();
    expect(skewEvents()).toEqual(["chunk_error"]);
  });
});

test("a chunk error caught by a React boundary still recovers, once", async () => {
  const loc = setup();
  const message = "Failed to fetch dynamically imported module: https://app/assets/Settings-1.js";
  const reported: Omit<PulseError, "ts" | "pageId" | "route" | "count"> = {
    kind: "error",
    fingerprint: "f",
    type: "TypeError",
    message,
    frames: [],
    source: "boundary",
    handled: true,
    breadcrumbs: [],
  };
  // As pulse-errors reports a boundary-caught error - twice, as boundary and root handler might:
  pulse.track({ ...reported, count: 1 });
  pulse.track({ ...reported, count: 2 });
  expect(loc.calls).toEqual(["reload"]);
  await pulse.flush();
  expect(skewEvents()).toEqual(["chunk_error", "reload"]);
});

test.each([
  [Object.assign(new Error("x"), { name: "ChunkLoadError" }), true],
  [new Error("Loading CSS chunk 9 failed."), true],
  [new TypeError("Failed to fetch dynamically imported module: https://a/b.js"), true],
  [new TypeError("error loading dynamically imported module: https://a/b.js"), true],
  [new TypeError("Importing a module script failed."), true],
  [new TypeError("Failed to fetch"), false],
  [null, false],
])("isChunkLoadError(%p) = %p", (error, expected) => {
  expect(isChunkLoadError(error)).toBe(expected);
});

test("reload guard: once per target per window", () => {
  let now = 0;
  const guard = new ReloadGuard(sessionStorage, 1_000, () => now);
  expect(guard.allow("dpl_2")).toBe(true);
  expect(guard.allow("dpl_2")).toBe(false);
  expect(guard.allow("dpl_3")).toBe(true);
  now = 5_000;
  expect(guard.allow("dpl_3")).toBe(true);
});

test("version handler is uncacheable and self-describing", async () => {
  const res = versionHandler("dpl_9")(new Request("https://a/_pulse/version"));
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(await res.json()).toEqual({ deployment: "dpl_9" });
});
