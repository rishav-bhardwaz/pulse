import { beforeEach, describe, expect, test } from "bun:test";
import { Pulse } from "@rishav-bhardwaz/pulse-core";
import { MemoryTransport } from "@rishav-bhardwaz/pulse-core/testing";
import type { MetricWithAttribution } from "web-vitals/attribution";
import { type LongAnimationFrame, loafProps } from "../src/loaf.ts";
import { sanitizeUrl } from "../src/url.ts";
import { attributionOf, type VitalsSource, vitals } from "../src/vitals.ts";

/** A web-vitals stand-in: tests fire metrics by hand. */
function fakeSource() {
  const callbacks = new Map<string, (m: MetricWithAttribution) => void>();
  const options: unknown[] = [];
  const on = (name: string) => (cb: (m: never) => void, opts?: unknown) => {
    callbacks.set(name, cb as (m: MetricWithAttribution) => void);
    options.push(opts);
  };
  const source = {
    onLCP: on("LCP"),
    onINP: on("INP"),
    onCLS: on("CLS"),
    onFCP: on("FCP"),
    onTTFB: on("TTFB"),
  };
  return {
    source: source as unknown as VitalsSource,
    options,
    fire: (m: Partial<MetricWithAttribution> & Pick<MetricWithAttribution, "name" | "value">) =>
      callbacks.get(m.name)!({
        rating: "good",
        id: `v6-${m.name}`,
        delta: m.value,
        entries: [],
        navigationType: "navigate",
        navigationId: 1,
        attribution: {},
        ...m,
      } as MetricWithAttribution),
  };
}

const LCP = {
  name: "LCP" as const,
  value: 2_431.7,
  rating: "needs-improvement" as const,
  attribution: {
    target: "main > img.hero",
    url: "https://cdn.example.test/hero.avif?sig=SECRET&w=1200",
    timeToFirstByte: 410.33,
    resourceLoadDelay: 900.1,
    resourceLoadDuration: 1_000,
    elementRenderDelay: 121.27,
  },
};

function setup(options: Parameters<typeof vitals>[0] = {}, sampleRate = 1) {
  const transport = new MemoryTransport();
  const fake = fakeSource();
  history.replaceState(null, "", "/");
  const pulse = new Pulse({
    app: "web",
    release: "1",
    transport,
    route: "/",
    sampleRate,
    plugins: [vitals({ source: fake.source, longAnimationFrames: false, ...options })],
  });
  return { pulse, transport, ...fake };
}

beforeEach(() => sessionStorage.clear());

describe("vitals", () => {
  test("reports metrics with flat, sanitised attribution", async () => {
    const { pulse, transport, fire, options } = setup();
    fire(LCP as never);
    await pulse.flush();
    expect(options[0]).toEqual({ reportAllChanges: false, reportSoftNavs: true });
    expect(transport.events[0]).toMatchObject({
      kind: "vital",
      name: "LCP",
      value: 2_432,
      rating: "needs-improvement",
      route: "/",
      attribution: {
        target: "main > img.hero",
        url: "https://cdn.example.test/hero.avif",
        timeToFirstByte: 410.3,
        elementRenderDelay: 121.3,
      },
    });
  });

  test("a late CLS belongs to the page view it happened on, not the current one", async () => {
    const { pulse, transport, fire } = setup();
    const home = pulse.pageId;
    history.pushState(null, "", "/orders/42");
    pulse.navigate("/orders/[id]");
    const order = pulse.pageId;
    fire({ name: "CLS", value: 0.123456 } as never); // hard-load CLS, finalised after the navigation
    fire({
      name: "INP",
      value: 320,
      navigationType: "soft-navigation",
      navigationURL: "https://app.example.test/orders/42",
    } as never);
    await pulse.flush();
    expect(transport.events.map((e) => [e.kind === "vital" && e.name, e.route, e.pageId])).toEqual([
      ["CLS", "/", home],
      ["INP", "/orders/[id]", order],
    ]);
    expect(transport.events[0]).toMatchObject({ value: 0.1235 });
  });

  test("INP keeps the longest script and the subparts", () => {
    const a = attributionOf({
      name: "INP",
      value: 480,
      attribution: {
        interactionTarget: "button#pay",
        interactionType: "pointer",
        inputDelay: 12,
        processingDuration: 390,
        presentationDelay: 78,
        loadState: "complete",
        longestScript: {
          entry: {
            sourceURL: "https://app.example.test/_next/static/chunks/cart.js?v=9",
            invoker: "BUTTON#pay.onclick",
          },
          subpart: "processing-duration",
          intersectingDuration: 350,
        },
        totalScriptDuration: 371,
        totalStyleAndLayoutDuration: 40,
      },
    } as unknown as MetricWithAttribution);
    expect(a).toMatchObject({
      target: "button#pay",
      processingDuration: 390,
      scriptUrl: "https://app.example.test/_next/static/chunks/cart.js",
      scriptInvoker: "BUTTON#pay.onclick",
      scriptSubpart: "processing-duration",
      scriptDuration: 350,
    });
  });

  test("an unsampled session starts nothing", () => {
    const { options } = setup({}, 0);
    expect(options).toHaveLength(0);
  });
});

describe("long animation frames", () => {
  test("summarise the worst script of a frame", () => {
    const frame: LongAnimationFrame = {
      startTime: 1_000,
      duration: 260,
      blockingDuration: 210,
      renderStart: 1_230,
      styleAndLayoutStart: 1_240,
      scripts: [
        {
          duration: 30,
          invoker: "TimerHandler:setTimeout",
          invokerType: "user-callback",
          sourceURL: "https://t.example/tag.js",
          sourceFunctionName: "",
          forcedStyleAndLayoutDuration: 0,
        },
        {
          duration: 190,
          invoker: "DIV.onclick",
          invokerType: "event-listener",
          sourceURL: "https://app.example.test/app.js?x=1",
          sourceFunctionName: "renderList",
          forcedStyleAndLayoutDuration: 44,
        },
      ],
    };
    expect(loafProps(frame)).toEqual({
      duration: 260,
      blockingDuration: 210,
      styleAndLayout: 20,
      scripts: 2,
      scriptUrl: "https://app.example.test/app.js",
      scriptFunction: "renderList",
      scriptInvoker: "DIV.onclick",
      scriptInvokerType: "event-listener",
      scriptDuration: 190,
      forcedLayout: 44,
    });
  });
});

test("sanitizeUrl strips queries and fragments and survives junk", () => {
  expect(sanitizeUrl("https://a.test/p?token=1#x")).toBe("https://a.test/p");
  expect(sanitizeUrl("/relative/path?q=1")).toBe("https://app.example.test/relative/path");
  expect(sanitizeUrl("data:image/png;base64,AAAA")).toBe("data:…");
  expect(sanitizeUrl(undefined)).toBeNull();
});
