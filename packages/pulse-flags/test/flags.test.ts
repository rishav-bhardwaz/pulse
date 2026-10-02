import { beforeEach, describe, expect, test } from "bun:test";
import { type ExposureEvent, Pulse } from "@rishav-bhardwaz/pulse-core";
import { MemoryTransport } from "@rishav-bhardwaz/pulse-core/testing";
import { createFlags, type FlagProvider, flagsPlugin } from "../src/client.ts";
import { bootstrapScript, bucket, defineFlags, evaluateFlags } from "../src/define.ts";
import { readOverrides } from "../src/overrides.ts";
import { posthogProvider } from "../src/posthog.ts";

const FLAGS = defineFlags({
  newCheckout: { variants: ["off", "on"], default: "off", rollout: { off: 80, on: 20 } },
  pricingPage: { variants: ["control", "annual-first", "monthly-first"], default: "control" },
  banner: { variants: ["off", "on"], default: "off" },
});

function setup(options: Partial<Parameters<typeof createFlags<typeof FLAGS>>[0]> = {}) {
  const transport = new MemoryTransport();
  const flags = createFlags({ definitions: FLAGS, url: "https://app.example.test/", ...options });
  const pulse = new Pulse({
    app: "web",
    release: "1",
    transport,
    plugins: [flagsPlugin(flags as never)],
  });
  const exposures = async () => {
    await pulse.flush();
    return transport.events
      .filter((e): e is ExposureEvent => e.kind === "exposure")
      .map((e) => `${e.flag}=${e.variant}`);
  };
  return { flags, pulse, exposures };
}

beforeEach(() => sessionStorage.clear());

describe("definitions and rollout", () => {
  test("defaults and weights are checked", () => {
    expect(() => defineFlags({ x: { variants: ["a"], default: "b" as "a" } })).toThrow(
      "not a variant",
    );
    expect(() =>
      defineFlags({ x: { variants: ["a", "b"], default: "a", rollout: { a: 50, b: 40 } } }),
    ).toThrow("sum to 90");
  });

  test("buckets are deterministic, close to their weights, and stable as a rollout grows", () => {
    const users = Array.from({ length: 5_000 }, (_, i) => `user-${i}`);
    const at20 = users.filter((u) => bucket("newCheckout", u, FLAGS.newCheckout) === "on");
    expect(at20.length / users.length).toBeGreaterThan(0.18);
    expect(at20.length / users.length).toBeLessThan(0.22);
    expect(bucket("newCheckout", "user-7", FLAGS.newCheckout)).toBe(
      bucket("newCheckout", "user-7", FLAGS.newCheckout),
    );
    // Raising "on" (the last variant) from 20% to 50% only adds users: the top
    // of the hash range stays "on", so nobody flips back to "off".
    const grown = { ...FLAGS.newCheckout, rollout: { off: 50, on: 50 } };
    const at50 = new Set(users.filter((u) => bucket("newCheckout", u, grown) === "on"));
    expect(at20.filter((u) => !at50.has(u))).toHaveLength(0);
  });

  test("server evaluation equals the browser's", () => {
    const server = evaluateFlags(FLAGS, "user-42");
    const { flags } = setup({ subject: "user-42" });
    expect(flags.all()).toEqual(server);
  });

  test("bootstrap script cannot break out of its tag", () => {
    const script = bootstrapScript({ banner: "</script><script>alert(1)</script>" });
    expect(script).not.toContain("</script>");
    expect(script).toContain("\\u003c/script\\u003e");
  });
});

describe("client", () => {
  test("precedence: override > bootstrap > provider > rollout > default", () => {
    const provider: FlagProvider = {
      values: () => ({ pricingPage: "monthly-first", banner: true }),
    };
    const { flags } = setup({
      url: "https://app.example.test/?pulse-flags=newCheckout:on",
      bootstrap: { pricingPage: "annual-first" },
      provider,
      subject: "user-1",
    });
    expect(flags.explain("newCheckout")).toEqual({ variant: "on", source: "override" });
    expect(flags.explain("pricingPage")).toEqual({ variant: "annual-first", source: "bootstrap" });
    expect(flags.explain("banner")).toEqual({ variant: "on", source: "provider" });
  });

  test("invalid values from anywhere fall through to the next source", () => {
    const { flags } = setup({
      bootstrap: { pricingPage: "deleted-variant" },
      provider: { values: () => ({ banner: "maybe" }) },
    });
    expect(flags.explain("pricingPage").source).toBe("default");
    expect(flags.get("banner")).toBe("off");
  });

  test("an exposure is logged once per variant per session, never for peeks or overrides", async () => {
    const { flags, exposures } = setup({
      url: "https://app.example.test/?pulse-flags=banner:on",
      bootstrap: { pricingPage: "annual-first" },
    });
    flags.get("pricingPage");
    flags.get("pricingPage");
    flags.peek("newCheckout");
    flags.get("banner");
    expect(await exposures()).toEqual(["pricingPage=annual-first"]);
  });

  test("values hold still within a page view; a navigation picks up changes", () => {
    let value = "control";
    let notify = () => {};
    const provider: FlagProvider = {
      values: () => ({ pricingPage: value }),
      subscribe: (l) => {
        notify = l;
        return () => {};
      },
    };
    const { flags, pulse } = setup({ provider });
    let changes = 0;
    flags.subscribe(() => changes++);
    expect(flags.get("pricingPage")).toBe("control");
    value = "monthly-first";
    notify();
    expect(changes).toBe(1);
    expect(flags.get("pricingPage")).toBe("control"); // not under the user's cursor
    pulse.navigate("/pricing");
    expect(flags.get("pricingPage")).toBe("monthly-first");
  });

  test("live mode applies provider changes immediately", () => {
    let value = "control";
    let notify = () => {};
    const { flags } = setup({
      live: true,
      provider: {
        values: () => ({ pricingPage: value }),
        subscribe: (l) => {
          notify = l;
          return () => {};
        },
      },
    });
    expect(flags.get("pricingPage")).toBe("control");
    value = "annual-first";
    notify();
    expect(flags.get("pricingPage")).toBe("annual-first");
  });

  test("unknown flags are a programming error", () => {
    const { flags } = setup();
    expect(() => flags.get("nope" as "banner")).toThrow('unknown flag "nope"');
  });
});

test("overrides persist for the tab and clear with an empty parameter", () => {
  expect(readOverrides("https://a/?pulse-flags=x:on,y:b", sessionStorage)).toEqual({
    x: "on",
    y: "b",
  });
  expect(readOverrides("https://a/next", sessionStorage)).toEqual({ x: "on", y: "b" });
  expect(readOverrides("https://a/?pulse-flags=", sessionStorage)).toEqual({});
  expect(readOverrides("https://a/", sessionStorage)).toEqual({});
});

test("posthog provider maps booleans and forwards changes", () => {
  let cb = () => {};
  const ph = {
    getFeatureFlag: (k: string) => ({ banner: true, pricingPage: "annual-first" })[k],
    onFeatureFlags: (c: () => void) => {
      cb = c;
      return () => {};
    },
  };
  const provider = posthogProvider(ph, ["banner", "pricingPage"]);
  const { flags } = setup({ provider });
  expect(flags.all()).toMatchObject({ banner: "on", pricingPage: "annual-first" });
  let changed = false;
  flags.subscribe(() => (changed = true));
  cb();
  expect(changed).toBe(true);
});
