import { describe, expect, test } from "bun:test";
import { beaconTransport } from "../src/transport.ts";

function fakes(status = 204) {
  const calls: { via: string; size: number; init?: RequestInit }[] = [];
  const fetch = (async (_url: string, init?: RequestInit) => {
    calls.push({ via: "fetch", size: String(init?.body).length, init });
    return new Response(null, { status });
  }) as typeof globalThis.fetch;
  let beaconOk = true;
  const sendBeacon = (_url: string, data: BodyInit) => {
    calls.push({ via: "beacon", size: (data as Blob).size });
    return beaconOk;
  };
  return { calls, fetch, sendBeacon, refuseBeacon: () => (beaconOk = false) };
}

describe("beaconTransport", () => {
  test("fetch while the page lives: text/plain, keepalive, no credentials", async () => {
    const f = fakes();
    expect(await beaconTransport("/c", f).send('{"a":1}', { unloading: false })).toBe(true);
    expect(f.calls[0]!.via).toBe("fetch");
    expect(f.calls[0]!.init).toMatchObject({
      method: "POST",
      keepalive: true,
      credentials: "omit",
      headers: { "content-type": "text/plain;charset=UTF-8" },
    });
  });

  test("a beacon while unloading; fetch if the browser refuses the beacon", async () => {
    const f = fakes();
    const t = beaconTransport("/c", f);
    expect(await t.send("x", { unloading: true })).toBe(true);
    f.refuseBeacon();
    expect(await t.send("x", { unloading: true })).toBe(true);
    expect(f.calls.map((c) => c.via)).toEqual(["beacon", "beacon", "fetch"]);
  });

  test("bodies over the keepalive budget go by plain fetch", async () => {
    const f = fakes();
    await beaconTransport("/c", f).send("x".repeat(70_000), { unloading: true });
    expect(f.calls.map((c) => c.via)).toEqual(["fetch"]);
    expect(f.calls[0]!.init?.keepalive).toBe(false);
  });

  test.each([
    [204, true],
    [400, true],
    [413, true],
    [408, false],
    [429, false],
    [500, false],
    [503, false],
  ])("HTTP %i settles the batch: %p", async (status, settled) => {
    expect(await beaconTransport("/c", fakes(status)).send("x", { unloading: false })).toBe(
      settled,
    );
  });

  test("a network error leaves the batch for retry", async () => {
    const fetch = (async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof globalThis.fetch;
    expect(await beaconTransport("/c", { fetch }).send("x", { unloading: false })).toBe(false);
  });
});
