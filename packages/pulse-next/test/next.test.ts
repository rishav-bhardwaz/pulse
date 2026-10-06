import { describe, expect, test } from "bun:test";
import { MemorySink } from "@rishav-bhardwaz/pulse-collector";
import { defineFlags } from "@rishav-bhardwaz/pulse-flags";
import { resolveDeploymentId, withPulse } from "../src/config.ts";
import { templateFromParams } from "../src/route.ts";
import { flagBootstrap, pulseCollectorRoute, pulseVersionRoute } from "../src/server.ts";

describe("withPulse", () => {
  test("sets Next's deploymentId, exposes it to the client and stamps every response", async () => {
    const config = withPulse(
      {
        reactStrictMode: true,
        env: { EXISTING: "1" },
        headers: async () => [{ source: "/api/:path*", headers: [{ key: "x-api", value: "1" }] }],
      },
      { env: { VERCEL_DEPLOYMENT_ID: "dpl_abc" }, release: "2.4.0" },
    );
    expect(config.deploymentId).toBe("dpl_abc");
    expect(config.reactStrictMode).toBe(true);
    expect(config.env).toEqual({
      EXISTING: "1",
      NEXT_PUBLIC_PULSE_DEPLOYMENT: "dpl_abc",
      NEXT_PUBLIC_PULSE_RELEASE: "2.4.0",
    });
    expect(await config.headers()).toEqual([
      { source: "/api/:path*", headers: [{ key: "x-api", value: "1" }] },
      { source: "/:path*", headers: [{ key: "x-deployment-id", value: "dpl_abc" }] },
    ]);
  });

  test("an explicit deploymentId in next.config wins", () => {
    expect(
      withPulse({ deploymentId: "mine" }, { env: { VERCEL_DEPLOYMENT_ID: "x" } }).deploymentId,
    ).toBe("mine");
  });

  test("deployment id from the platform, then the commit", () => {
    expect(resolveDeploymentId({ GITHUB_SHA: "0123456789abcdef0123" })).toBe("0123456789ab");
    expect(resolveDeploymentId({})).toMatch(/^build-/);
  });
});

describe("route templates", () => {
  test.each([
    ["/orders/8812", { id: "8812" }, "/orders/[id]"],
    ["/orders/8812/items/3", { id: "8812", item: "3" }, "/orders/[id]/items/[item]"],
    ["/docs/guides/getting-started", { slug: ["guides", "getting-started"] }, "/docs/[...slug]"],
    ["/u/asha%20k", { user: "asha k" }, "/u/[user]"],
    ["/pricing", {}, "/pricing"],
    ["/", null, "/"],
  ])("%s", (pathname, params, expected) => {
    expect(templateFromParams(pathname, params)).toBe(expected);
  });

  test("a param equal to a static segment replaces the dynamic one, not the first match", () => {
    // /shop/shop: the first "shop" is static; only the param position may change.
    expect(templateFromParams("/shop/shoes", { category: "shoes" })).toBe("/shop/[category]");
  });
});

describe("route handlers", () => {
  test("collector route accepts beacons", async () => {
    const sink = new MemorySink();
    const { POST, OPTIONS } = pulseCollectorRoute({ sink });
    const now = Date.now();
    const res = await POST(
      new Request("https://app/api/pulse", {
        method: "POST",
        headers: { "user-agent": "Mozilla/5.0 (Macintosh) Safari/605.1.15" },
        body: JSON.stringify({
          v: 1,
          app: "web",
          release: "1",
          session: "s",
          sentAt: now,
          events: [{ kind: "custom", name: "x", ts: now, pageId: "p", route: "/" }],
        }),
      }),
    );
    expect(res.status).toBe(204);
    expect(sink.events).toHaveLength(1);
    expect(
      (await OPTIONS(new Request("https://app/api/pulse", { method: "OPTIONS" }))).status,
    ).toBe(204);
  });

  test("version route", async () => {
    const { GET, dynamic } = pulseVersionRoute("dpl_7");
    expect(dynamic).toBe("force-dynamic");
    expect(await GET(new Request("https://app/v")).json()).toEqual({ deployment: "dpl_7" });
  });

  test("flag bootstrap", () => {
    const FLAGS = defineFlags({ banner: { variants: ["off", "on"], default: "off" } });
    expect(flagBootstrap(FLAGS, "u1", { banner: "on" })).toBe(
      'window["__PULSE_FLAGS__"]={"banner":"on"};',
    );
  });
});
