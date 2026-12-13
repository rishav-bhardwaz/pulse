import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  type ExposureEvent,
  Pulse,
  type ErrorEvent as PulseError,
} from "@rishav-bhardwaz/pulse-core";
import { MemoryTransport } from "@rishav-bhardwaz/pulse-core/testing";
import { errors } from "@rishav-bhardwaz/pulse-errors";
import { createFlags, defineFlags } from "@rishav-bhardwaz/pulse-flags";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { PulseProvider } from "../src/context.tsx";
import { ErrorBoundary } from "../src/error-boundary.tsx";
import { createFlagHooks, useFlag, useRouteTemplate } from "../src/hooks.ts";
import { reactRootErrorHandlers } from "../src/root.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FLAGS = defineFlags({ checkout: { variants: ["classic", "one-page"], default: "classic" } });

let pulse: Pulse;
let transport: MemoryTransport;
let root: Root;
let container: HTMLElement;

// These tests throw on purpose; React logs every caught render error with
// console.error. Keep the output for real failures, not the expected ones.
const consoleError = console.error;

beforeEach(() => {
  console.error = () => {};
  sessionStorage.clear();
  transport = new MemoryTransport();
  pulse = new Pulse({ app: "web", release: "1", transport, route: "/", plugins: [errors()] });
  container = document.createElement("div");
  document.body.replaceChildren(container);
});
afterEach(async () => {
  act(() => root?.unmount());
  await pulse.destroy();
  console.error = consoleError;
});

function render(ui: React.ReactNode, options = {}) {
  root = createRoot(container, options);
  act(() => root.render(ui));
}

const reported = async () => {
  await pulse.flush();
  return transport.events.filter((e): e is PulseError => e.kind === "error");
};

function Bomb({ when }: { when: boolean }) {
  if (when) throw new TypeError("cart.items is undefined");
  return <p>cart</p>;
}

let setBroken: (b: boolean) => void = () => {};
let setRoute: (r: string) => void = () => {};
function ResettableApp() {
  const [broken, sb] = useState(true);
  const [route, sr] = useState("/a");
  setBroken = sb;
  setRoute = sr;
  return (
    <ErrorBoundary
      resetKeys={[route]}
      fallback={({ reset }) => (
        <button type="button" onClick={reset}>
          retry
        </button>
      )}
    >
      <Bomb when={broken} />
    </ErrorBoundary>
  );
}

function Checkout() {
  return <p>{useFlag<typeof FLAGS, "checkout">("checkout", "classic")}</p>;
}

const typed = createFlagHooks(FLAGS);

function TypedCheckout() {
  const variant: "classic" | "one-page" = typed.useFlag("checkout");
  return <p>{variant}</p>;
}

// Compile-time only (never called): `bun run typecheck` fails if these regress.
export function useFlagTypes(): void {
  // @ts-expect-error - not a defined flag
  typed.useFlag("chekout");
  // @ts-expect-error - "on" is not a variant of checkout
  const wrong: "on" = typed.useFlag("checkout");
  const client: { get(flag: "checkout"): "classic" | "one-page" } | null = typed.useFlags();
  void wrong;
  void client;
}

let go: (t: string) => void = () => {};
function Page() {
  const [template, set] = useState("/orders");
  go = set;
  useRouteTemplate(template);
  return null;
}

describe("ErrorBoundary", () => {
  test("shows the fallback and reports once, with the component stack and boundary name", async () => {
    render(
      <PulseProvider pulse={pulse}>
        <ErrorBoundary name="cart" fallback={<p>Something went wrong</p>}>
          <Bomb when />
        </ErrorBoundary>
      </PulseProvider>,
      reactRootErrorHandlers(pulse),
    );
    expect(container.textContent).toBe("Something went wrong");
    const errs = await reported();
    expect(errs).toHaveLength(1); // boundary and onCaughtError both saw it: one report
    expect(errs[0]).toMatchObject({ type: "TypeError", source: "boundary", handled: true });
    expect(errs[0]!.componentStack).toContain("boundary: cart");
    expect(errs[0]!.componentStack).toContain("Bomb");
  });

  test("resets by button, and by resetKeys", () => {
    render(
      <PulseProvider pulse={pulse}>
        <ResettableApp />
      </PulseProvider>,
    );
    expect(container.textContent).toBe("retry");
    act(() => setBroken(false));
    expect(container.textContent).toBe("retry"); // still showing the fallback
    act(() => container.querySelector("button")!.click());
    expect(container.textContent).toBe("cart");
    act(() => setBroken(true));
    expect(container.textContent).toBe("retry");
    act(() => {
      setBroken(false);
      setRoute("/b");
    });
    expect(container.textContent).toBe("cart");
  });

  test("works without a provider (server render, telemetry off)", () => {
    render(
      <ErrorBoundary fallback={<p>fallback</p>}>
        <Bomb when />
      </ErrorBoundary>,
    );
    expect(container.textContent).toBe("fallback");
  });
});

describe("hooks", () => {
  test("useFlag renders the variant and logs one exposure", async () => {
    const flags = createFlags({
      definitions: FLAGS,
      bootstrap: { checkout: "one-page" },
      url: "https://a/",
    });
    flags.attach(pulse);
    render(
      <PulseProvider pulse={pulse} flags={flags}>
        <Checkout />
        <Checkout />
      </PulseProvider>,
    );
    expect(container.textContent).toBe("one-pageone-page");
    await pulse.flush();
    expect(transport.events.filter((e): e is ExposureEvent => e.kind === "exposure")).toHaveLength(
      1,
    );
  });

  test("createFlagHooks: typed useFlag reads the client, logs one exposure", async () => {
    const flags = createFlags({
      definitions: FLAGS,
      bootstrap: { checkout: "one-page" },
      url: "https://a/",
    });
    render(
      <PulseProvider pulse={pulse} flags={flags}>
        <TypedCheckout />
      </PulseProvider>,
    );
    flags.attach(pulse);
    expect(container.textContent).toBe("one-page");
    act(() =>
      root.render(
        <PulseProvider pulse={pulse} flags={flags}>
          <TypedCheckout />
          <TypedCheckout />
        </PulseProvider>,
      ),
    );
    await pulse.flush();
    expect(transport.events.filter((e) => e.kind === "exposure")).toHaveLength(1);
  });

  test("createFlagHooks: without a client, the flag's own default", () => {
    render(<TypedCheckout />);
    expect(container.textContent).toBe("classic");
  });

  test("useFlag falls back without a flags client", () => {
    render(<Checkout />);
    expect(container.textContent).toBe("classic");
  });

  test("useRouteTemplate starts a page view per template", () => {
    render(
      <PulseProvider pulse={pulse}>
        <Page />
      </PulseProvider>,
    );
    const first = pulse.pageId;
    act(() => go("/orders/[id]"));
    expect(pulse.route).toBe("/orders/[id]");
    expect(pulse.pageId).not.toBe(first);
  });
});

test("recoverable errors report their cause", async () => {
  const handlers = reactRootErrorHandlers(pulse);
  const mismatch = new Error(
    "Hydration failed because the server rendered text didn't match the client.",
  );
  handlers.onRecoverableError(
    Object.assign(new Error("There was an error while hydrating."), { cause: mismatch }),
    {
      componentStack: "\n    at Price",
    },
  );
  const errs = await reported();
  expect(errs[0]).toMatchObject({ message: mismatch.message, handled: true });
});
