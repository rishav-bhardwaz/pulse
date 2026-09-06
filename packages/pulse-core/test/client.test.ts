import { beforeEach, describe, expect, test } from "bun:test";
import { Pulse } from "../src/client.ts";
import { hash01 } from "../src/ids.ts";
import { Session } from "../src/session.ts";
import { MemoryTransport } from "../src/testing.ts";

function setup(overrides: Partial<ConstructorParameters<typeof Pulse>[0]> = {}) {
  const transport = new MemoryTransport();
  const pulse = new Pulse({
    app: "web",
    release: "1.2.3",
    transport,
    flushIntervalMs: 10_000,
    ...overrides,
  });
  return { pulse, transport };
}
const custom = (name: string, props = {}) => ({ kind: "custom" as const, name, props });

beforeEach(() => sessionStorage.clear());

describe("Pulse", () => {
  test("stamps events with time, page view and route, and batches them", async () => {
    const { pulse, transport } = setup({ route: "/orders/[id]", deployment: "dpl_1" });
    pulse.track(custom("a"));
    pulse.track(custom("b"));
    await pulse.flush();
    expect(transport.batches).toHaveLength(1);
    const [batch] = transport.batches;
    expect(batch).toMatchObject({
      v: 1,
      app: "web",
      release: "1.2.3",
      deployment: "dpl_1",
      session: pulse.session,
    });
    expect(batch!.events.map((e) => [e.kind, e.route, e.pageId])).toEqual([
      ["custom", "/orders/[id]", pulse.pageId],
      ["custom", "/orders/[id]", pulse.pageId],
    ]);
  });

  test("a soft navigation starts a new page view", async () => {
    const { pulse, transport } = setup({ route: "/" });
    pulse.track(custom("home"));
    const first = pulse.pageId;
    pulse.navigate("/orders/[id]");
    pulse.navigate("/orders/[id]"); // same route: same page view
    pulse.track(custom("order"));
    await pulse.flush();
    const [a, b] = transport.events;
    expect(a!.pageId).toBe(first);
    expect(b).toMatchObject({ route: "/orders/[id]" });
    expect(b!.pageId).not.toBe(first);
  });

  test("flushes as soon as a batch is full", async () => {
    const { pulse, transport } = setup({ maxBatchEvents: 3 });
    for (let i = 0; i < 3; i++) pulse.track(custom(`e${i}`));
    await Bun.sleep(0);
    expect(transport.events).toHaveLength(3);
  });

  test("splits batches to stay under the byte limit, dropping only what can never fit", async () => {
    const { pulse, transport } = setup({ maxBatchBytes: 2_000 });
    for (let i = 0; i < 20; i++) pulse.track(custom(`e${i}`, { pad: "x".repeat(200) }));
    pulse.track(custom("huge", { pad: "x".repeat(5_000) }));
    pulse.track(custom("after"));
    await pulse.flush();
    expect(transport.batches.length).toBeGreaterThan(2);
    for (const b of transport.batches) expect(JSON.stringify(b).length).toBeLessThan(2_100);
    const names = transport.events.map((e) => (e.kind === "custom" ? e.name : ""));
    expect(names).toHaveLength(21);
    expect(names).not.toContain("huge");
    expect(names.at(-1)).toBe("after");
    expect(transport.batches.at(-1)!.dropped).toBe(1);
  });

  test("keeps events and their order while the collector is down, then delivers", async () => {
    const { pulse, transport } = setup();
    transport.fail = true;
    pulse.track(custom("1"));
    pulse.track(custom("2"));
    await pulse.flush();
    expect(pulse.pending).toBe(2);
    transport.fail = false;
    pulse.track(custom("3"));
    await pulse.flush();
    expect(transport.events.map((e) => (e.kind === "custom" ? e.name : ""))).toEqual([
      "1",
      "2",
      "3",
    ]);
  });

  test("a bounded queue drops the oldest and reports how many", async () => {
    const { pulse, transport } = setup({ maxQueue: 5, maxBatchEvents: 100 });
    transport.fail = true;
    for (let i = 0; i < 8; i++) pulse.track(custom(`${i}`));
    transport.fail = false;
    await pulse.flush();
    expect(transport.events.map((e) => (e.kind === "custom" ? e.name : ""))).toEqual([
      "3",
      "4",
      "5",
      "6",
      "7",
    ]);
    expect(transport.batches[0]!.dropped).toBe(3);
  });

  test("sends with the unload path when the page is hidden", async () => {
    const { pulse, transport } = setup();
    pulse.track(custom("last words"));
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    await Bun.sleep(0);
    expect(transport.batches[0]).toMatchObject({ unloading: true });
    await pulse.destroy();
  });

  test("beforeSend scrubs or drops; a throwing beforeSend drops safely", async () => {
    const { pulse, transport } = setup({
      beforeSend: (e) => {
        if (e.kind !== "custom") return e;
        if (e.name === "drop") return null;
        if (e.name === "boom") throw new Error("bug in scrubber");
        return { ...e, props: { email: "[redacted]" } };
      },
    });
    pulse.track(custom("keep", { email: "a@b.c" }));
    pulse.track(custom("drop"));
    pulse.track(custom("boom"));
    await pulse.flush();
    expect(transport.events).toEqual([
      expect.objectContaining({ name: "keep", props: { email: "[redacted]" } }),
    ]);
  });

  test("sampling is per session and nested across kinds", () => {
    let vitalsOnly = 0;
    let errorsOnly = 0;
    for (let i = 0; i < 400; i++) {
      sessionStorage.clear();
      const { pulse } = setup({ sampleRate: { vital: 0.1, error: 0.5 } });
      const v = pulse.sampled("vital");
      const e = pulse.sampled("error");
      if (v && !e) vitalsOnly++;
      if (e && !v) errorsOnly++;
      expect(pulse.sampled("custom")).toBe(true);
    }
    expect(vitalsOnly).toBe(0); // a session sampled at 10% is always inside the 50%
    expect(errorsOnly).toBeGreaterThan(100);
  });

  test("a failing plugin does not take the client down; teardowns run on destroy", async () => {
    const calls: string[] = [];
    const { pulse } = setup({
      plugins: [
        {
          name: "broken",
          setup() {
            throw new Error("nope");
          },
        },
        {
          name: "ok",
          setup() {
            calls.push("setup");
            return () => calls.push("teardown");
          },
        },
      ],
    });
    await pulse.destroy();
    expect(calls).toEqual(["setup", "teardown"]);
    pulse.track(custom("after destroy"));
    expect(pulse.pending).toBe(0);
  });

  test("needs somewhere to send", () => {
    expect(() => new Pulse({ app: "a", release: "1" })).toThrow("endpoint or transport");
  });
});

describe("Session", () => {
  test("survives a reload, rotates after inactivity", () => {
    let now = 0;
    const a = new Session(sessionStorage, () => now, 1_000);
    const id = a.id;
    now = 500;
    expect(new Session(sessionStorage, () => now, 1_000).id).toBe(id);
    now = 5_000;
    expect(new Session(sessionStorage, () => now, 1_000).id).not.toBe(id);
  });

  test("works when storage throws", () => {
    const broken = {
      getItem() {
        throw new Error("SecurityError");
      },
      setItem() {
        throw new Error("SecurityError");
      },
    } as unknown as Storage;
    const s = new Session(broken, () => 0);
    expect(s.id).toMatch(/^[0-9a-f-]{36}$/);
  });
});

test("hash01 is stable and spread", () => {
  expect(hash01("abc")).toBe(hash01("abc"));
  const values = Array.from({ length: 1_000 }, (_, i) => hash01(`session-${i}`));
  const low = values.filter((v) => v < 0.5).length;
  expect(low).toBeGreaterThan(420);
  expect(low).toBeLessThan(580);
});
