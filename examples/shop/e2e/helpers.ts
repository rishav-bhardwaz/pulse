import type { APIRequestContext, Page } from "@playwright/test";
import type { PulseEvent } from "@rishav-bhardwaz/pulse-core";

export type Stored = PulseEvent & {
  deployment: string | null;
  session: string;
  client: { browser: string };
};

export async function reset(request: APIRequestContext, deployment = "dpl_a") {
  await request.post(`/__test/reset?deployment=${deployment}`);
}

export async function deploy(request: APIRequestContext, deployment = "dpl_b") {
  await request.post(`/__test/deploy?deployment=${deployment}`);
}

/** Make the page believe it was hidden - what a tab switch or closing the app does. */
export async function hide(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

export async function events(request: APIRequestContext): Promise<Stored[]> {
  return (await request.get("/__test/events")).json();
}

/** Poll the collector until `predicate` holds. */
export async function waitForEvents(
  request: APIRequestContext,
  predicate: (events: Stored[]) => boolean,
  timeoutMs = 10_000,
): Promise<Stored[]> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const all = await events(request);
    if (predicate(all) || Date.now() > deadline) return all;
    await new Promise((r) => setTimeout(r, 100));
  }
}
