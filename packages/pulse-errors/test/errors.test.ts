import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Pulse, type ErrorEvent as PulseError } from "@rishav-bhardwaz/pulse-core";
import { MemoryTransport } from "@rishav-bhardwaz/pulse-core/testing";
import { describeElement } from "../src/breadcrumbs.ts";
import { fingerprint, normalizeFile, normalizeMessage } from "../src/fingerprint.ts";
import { parseStack } from "../src/stack.ts";
import { captureError, errors, errorTracker } from "../src/tracker.ts";

const V8_STACK = `TypeError: Cannot read properties of undefined (reading 'total')
    at renderSummary (https://cdn.example.test/_next/static/chunks/app/checkout/page-3f2a9c1b8d.js:1:23456)
    at async loadCart (https://cdn.example.test/_next/static/chunks/main-a1b2c3d4.js:2:999)
    at https://cdn.example.test/_next/static/chunks/main-a1b2c3d4.js:9:10
    at Array.forEach (<anonymous>)`;
const GECKO_STACK = `renderSummary@https://cdn.example.test/_next/static/chunks/app/checkout/page-3f2a9c1b8d.js:1:23456
loadCart@https://cdn.example.test/_next/static/chunks/main-a1b2c3d4.js:2:999
@https://cdn.example.test/_next/static/chunks/main-a1b2c3d4.js:9:10`;

describe("stacks", () => {
  test("parses V8 and Gecko/JSC formats to the same frames", () => {
    const v8 = parseStack(V8_STACK);
    expect(v8[0]).toEqual({
      fn: "renderSummary",
      file: "https://cdn.example.test/_next/static/chunks/app/checkout/page-3f2a9c1b8d.js",
      line: 1,
      col: 23456,
    });
    expect(v8.map((f) => f.fn)).toEqual(["renderSummary", "loadCart", "?"]);
    expect(parseStack(GECKO_STACK).map((f) => [f.fn, f.line])).toEqual([
      ["renderSummary", 1],
      ["loadCart", 2],
      ["?", 9],
    ]);
  });
});

describe("fingerprints", () => {
  test("variable parts of messages are normalised", () => {
    expect(normalizeMessage("Order 8812 not found for 0f8fad5b-d9cb-469f-a165-70867728950e")).toBe(
      "Order <n> not found for <uuid>",
    );
    expect(normalizeMessage("GET https://api.test/x?id=3 failed")).toBe("GET <url> failed");
  });

  test("content hashes and build ids are not part of the file", () => {
    expect(normalizeFile("https://cdn.test/_next/static/chunks/app/page-3f2a9c1b8d.js?v=2")).toBe(
      "/_next/static/chunks/app/page-<hash>.js",
    );
    expect(normalizeFile("https://app.test/assets/index.8c1d2e9f.mjs")).toBe(
      "/assets/index.<hash>.mjs",
    );
  });

  test("same bug, next deploy, other browser, other user: same fingerprint", () => {
    const nextDeploy = V8_STACK.replaceAll("3f2a9c1b8d", "77aa00bb11").replace(
      ":1:23456",
      ":1:24001",
    );
    const a = fingerprint(
      "TypeError",
      "Cannot read properties of undefined (reading 'total')",
      parseStack(V8_STACK),
    );
    const b = fingerprint(
      "TypeError",
      "Cannot read properties of undefined (reading 'total')",
      parseStack(nextDeploy),
    );
    const c = fingerprint(
      "TypeError",
      "Cannot read properties of undefined (reading 'total')",
      parseStack(GECKO_STACK),
    );
    expect(a).toBe(b);
    expect(a).toBe(c);
    expect(a).toMatch(/^[0-9a-f]{16}$/);
  });

  test("different bugs: different fingerprints; minified names do not split groups", () => {
    const frames = parseStack(V8_STACK);
    expect(fingerprint("TypeError", "x is undefined", frames)).not.toBe(
      fingerprint("RangeError", "x is undefined", frames),
    );
    const minA = [{ fn: "Ke", file: "https://a/main-aaaaaaaa.js", line: 1, col: 5 }];
    const minB = [{ fn: "Zt", file: "https://a/main-bbbbbbbb.js", line: 1, col: 9 }];
    expect(fingerprint("Error", "boom", minA)).toBe(fingerprint("Error", "boom", minB));
  });
});

describe("errors plugin", () => {
  let pulse: Pulse;
  let transport: MemoryTransport;
  const sent = () => transport.events.filter((e): e is PulseError => e.kind === "error");

  beforeEach(() => {
    sessionStorage.clear();
    transport = new MemoryTransport();
    pulse = new Pulse({
      app: "web",
      release: "1",
      transport,
      route: "/checkout",
      plugins: [errors({ windowMs: 1_000 })],
    });
  });
  afterEach(() => pulse.destroy());

  test("uncaught errors and rejections are captured with breadcrumbs", async () => {
    document.body.innerHTML = `<button id="pay" class="btn primary">Pay ₹4,999 as Asha</button>`;
    document.getElementById("pay")!.click();
    const error = new TypeError("Cannot read properties of undefined (reading 'total')");
    dispatchEvent(new ErrorEvent("error", { error, message: error.message }));
    const rejection = new Event("unhandledrejection") as Event & { reason: unknown };
    rejection.reason = new Error("payment gateway timeout");
    dispatchEvent(rejection);
    await pulse.flush();

    expect(sent().map((e) => [e.type, e.source, e.handled])).toEqual([
      ["TypeError", "window", false],
      ["Error", "promise", false],
    ]);
    const crumbs = sent()[0]!.breadcrumbs;
    expect(crumbs).toContainEqual(
      expect.objectContaining({ type: "click", message: "button#pay.btn.primary" }),
    );
    expect(JSON.stringify(crumbs)).not.toContain("Asha"); // element text never leaves the page
  });

  test("a storm of one error becomes one event plus a count", async () => {
    for (let i = 0; i < 500; i++) captureError(pulse, new Error(`render failed for row ${i}`));
    await pulse.flush();
    expect(sent()).toHaveLength(1);
    errorTracker(pulse)!.flushCounts();
    await pulse.flush();
    expect(sent().map((e) => e.count)).toEqual([1, 499]);
  });

  test("the same error object is reported once, however many handlers see it", async () => {
    const error = new Error("seen twice");
    captureError(pulse, error, { source: "boundary" });
    dispatchEvent(new ErrorEvent("error", { error, message: error.message }));
    await pulse.flush();
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({ source: "boundary", handled: true });
  });

  test("noise is dropped: ResizeObserver, opaque Script error, extension-only stacks", async () => {
    dispatchEvent(
      new ErrorEvent("error", {
        message: "ResizeObserver loop completed with undelivered notifications.",
      }),
    );
    dispatchEvent(new ErrorEvent("error", { message: "Script error." }));
    const ext = new Error("extension bug");
    ext.stack = "Error: extension bug\n    at inject (chrome-extension://abcdef/content.js:1:2)";
    captureError(pulse, ext);
    await pulse.flush();
    expect(sent()).toHaveLength(0);
  });

  test("non-Error values are reported usefully", async () => {
    captureError(pulse, { code: "E_CART", status: 409 });
    captureError(pulse, "plain string");
    await pulse.flush();
    expect(sent().map((e) => [e.type, e.message])).toEqual([
      ["NonError", '{"code":"E_CART","status":409}'],
      ["Error", "plain string"],
    ]);
  });

  test("fetch breadcrumbs keep method, path and status - not the query", async () => {
    const realFetch = globalThis.fetch;
    await pulse.destroy();
    globalThis.fetch = (async () => new Response(null, { status: 502 })) as unknown as typeof fetch;
    pulse = new Pulse({ app: "web", release: "1", transport, plugins: [errors()] });
    await fetch("/api/cart?token=secret", { method: "post" });
    captureError(pulse, new Error("checkout failed"));
    await pulse.flush();
    expect(sent()[0]!.breadcrumbs.at(-1)).toMatchObject({
      type: "fetch",
      message: "POST /api/cart 502",
    });
    await pulse.destroy();
    expect(globalThis.fetch).not.toBe(realFetch); // our stub, restored by destroy
    globalThis.fetch = realFetch;
  });
});

test("describeElement prefers an explicit label and never reads text", () => {
  document.body.innerHTML = `<div data-pulse="add-to-cart"><span>Add Asha's item</span></div>`;
  expect(describeElement(document.querySelector("span"))).toBe("[data-pulse=add-to-cart]");
});
