import { describe, expect, test } from "bun:test";
import type { Batch } from "@rishav-bhardwaz/pulse-core";
import { createCollector } from "../src/collector.ts";
import { RateLimiter } from "../src/rate-limit.ts";
import { MemorySink } from "../src/sinks.ts";
import { isBot, parseClient } from "../src/user-agent.ts";

const CHROME_ANDROID =
  "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/160.0.0.0 Mobile Safari/537.36";
const SAFARI_MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_6) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15";
const NOW = Date.UTC(2026, 9, 10, 12);

const batch = (overrides: Partial<Batch> = {}): Batch => ({
  v: 1,
  app: "web",
  release: "1.0.0",
  session: "s-1",
  sentAt: NOW,
  events: [
    {
      kind: "vital",
      name: "LCP",
      value: 1800,
      rating: "good",
      id: "v5-1",
      navigationType: "navigate",
      ts: NOW - 1_000,
      pageId: "p-1",
      route: "/orders/[id]",
      attribution: { target: "img.hero", url: "https://cdn/x.avif" },
    },
  ],
  ...overrides,
});

function post(body: unknown, headers: Record<string, string> = {}) {
  return new Request("https://collect.example.test/v1", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers: {
      "content-type": "text/plain;charset=UTF-8",
      "user-agent": CHROME_ANDROID,
      ...headers,
    },
  });
}

function make(options: Partial<Parameters<typeof createCollector>[0]> = {}) {
  const sink = new MemorySink();
  return { sink, collect: createCollector({ sink, now: () => NOW, ...options }) };
}

describe("collector", () => {
  test("stores a valid batch with context, client and country", async () => {
    const { sink, collect } = make();
    const res = await collect(post(batch({ deployment: "dpl_9" }), { "cf-ipcountry": "IN" }));
    expect(res.status).toBe(204);
    expect(sink.events[0]).toMatchObject({
      kind: "vital",
      name: "LCP",
      app: "web",
      release: "1.0.0",
      deployment: "dpl_9",
      session: "s-1",
      route: "/orders/[id]",
      client: { browser: "chrome", os: "android", device: "mobile" },
      country: "IN",
      receivedAt: NOW,
    });
  });

  test("corrects event times for the client's clock skew", async () => {
    const { sink, collect } = make();
    const HOUR = 3_600_000;
    // This client's clock runs an hour slow.
    const b = batch({ sentAt: NOW - HOUR });
    b.events[0]!.ts = NOW - HOUR - 5_000;
    await collect(post(b));
    expect(sink.events[0]).toMatchObject({ ts: NOW - 5_000, clientTs: NOW - HOUR - 5_000 });
  });

  test("drops events too old or from the future, after correction", async () => {
    const { sink, collect } = make();
    const b = batch();
    b.events.push({ ...b.events[0]!, ts: NOW - 2 * 86_400_000 } as Batch["events"][number]);
    b.events.push({ ...b.events[0]!, ts: NOW + 600_000 } as Batch["events"][number]);
    await collect(post(b));
    expect(sink.events).toHaveLength(1);
  });

  test("rejects what is malformed or oversized, without retry-worthy statuses", async () => {
    const { collect } = make({ maxBodyBytes: 1_000 });
    expect((await collect(post("{nope"))).status).toBe(400);
    expect((await collect(post({ ...batch(), v: 2 }))).status).toBe(400);
    const long = batch();
    (long.events[0] as { route: string }).route = "x".repeat(400);
    expect((await collect(post(long))).status).toBe(400);
    expect((await collect(post({ pad: "x".repeat(2_000) }))).status).toBe(413);
    expect((await collect(new Request("https://c/v1", { method: "GET" }))).status).toBe(405);
  });

  test("CORS: preflight and response headers for allowed origins only", async () => {
    const { collect } = make({
      allowedOrigins: ["https://app.example.test", /\.preview\.example\.test$/],
    });
    const pre = await collect(
      new Request("https://c/v1", {
        method: "OPTIONS",
        headers: { origin: "https://pr-12.preview.example.test" },
      }),
    );
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-origin")).toBe(
      "https://pr-12.preview.example.test",
    );
    const ok = await collect(post(batch(), { origin: "https://app.example.test" }));
    expect(ok.headers.get("access-control-allow-origin")).toBe("https://app.example.test");
    expect((await collect(post(batch(), { origin: "https://evil.test" }))).status).toBe(403);
  });

  test("bots are accepted and ignored", async () => {
    const { sink, collect } = make();
    const res = await collect(
      post(batch(), { "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1)" }),
    );
    expect(res.status).toBe(204);
    expect(sink.events).toHaveLength(0);
  });

  test("unknown apps are refused", async () => {
    const { collect } = make({ apps: ["admin"] });
    expect((await collect(post(batch()))).status).toBe(403);
  });

  test("a failing sink answers 503 so the client keeps the batch", async () => {
    const errors: unknown[] = [];
    const collect = createCollector({
      sink: {
        write: async () => {
          throw new Error("db down");
        },
      },
      onError: (e) => errors.push(e),
      now: () => NOW,
    });
    expect((await collect(post(batch()))).status).toBe(503);
    expect(errors).toHaveLength(1);
  });

  test("rate limits per client IP", async () => {
    const { collect } = make({ rateLimitPerMinute: 2 });
    const from = (ip: string) => collect(post(batch(), { "x-forwarded-for": `${ip}, 10.0.0.1` }));
    expect((await from("1.1.1.1")).status).toBe(204);
    expect((await from("1.1.1.1")).status).toBe(204);
    expect((await from("1.1.1.1")).status).toBe(429);
    expect((await from("2.2.2.2")).status).toBe(204);
  });

  test("accepts what the browser client actually sends", async () => {
    const { Pulse } = await import("@rishav-bhardwaz/pulse-core");
    const { sink, collect } = make({ now: Date.now });
    const pulse = new Pulse({
      app: "web",
      release: "1.0.0",
      transport: { send: async (body) => (await collect(post(body))).status === 204 },
    });
    pulse.track({ kind: "custom", name: "checkout_started", props: { items: 3 } });
    pulse.track({ kind: "exposure", flag: "new-checkout", variant: "on" });
    await pulse.flush();
    expect(sink.events.map((e) => e.kind)).toEqual(["custom", "exposure"]);
    await pulse.destroy();
  });
});

describe("user agents", () => {
  test.each([
    [CHROME_ANDROID, { browser: "chrome", os: "android", device: "mobile" }],
    [SAFARI_MAC, { browser: "safari", os: "macos", device: "desktop" }],
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/160.0 Mobile/15E148 Safari/604.1",
      { browser: "chrome", os: "ios", device: "mobile" },
    ],
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/160.0.0.0 Safari/537.36 Edg/160.0",
      { browser: "edge", os: "windows", device: "desktop" },
    ],
    [
      "Mozilla/5.0 (Linux; Android 15; SM-X910) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/160.0.0.0 Safari/537.36",
      { browser: "chrome", os: "android", device: "tablet" },
    ],
  ])("%s", (ua, expected) => {
    expect(parseClient(ua)).toEqual(expected as ReturnType<typeof parseClient>);
  });

  test("bots", () => {
    expect(isBot("Mozilla/5.0 HeadlessChrome/160.0")).toBe(true);
    expect(isBot("")).toBe(true);
    expect(isBot(SAFARI_MAC)).toBe(false);
  });
});

test("rate limiter refills and bounds its memory", () => {
  let now = 0;
  const limiter = new RateLimiter(60, 1, 2, () => now);
  expect(limiter.take("a")).toBe(true);
  expect(limiter.take("a")).toBe(false);
  now = 1_000; // one token per second
  expect(limiter.take("a")).toBe(true);
  limiter.take("b");
  limiter.take("c"); // evicts "a", the least recently used
  expect(limiter.take("a")).toBe(true);
});
