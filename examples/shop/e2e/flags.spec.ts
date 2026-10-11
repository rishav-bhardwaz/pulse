import { expect, test } from "@playwright/test";
import { bucket } from "@rishav-bhardwaz/pulse-flags";
import { FLAGS } from "../src/flags.ts";
import { reset, waitForEvents } from "./helpers.ts";

test.beforeEach(({ request }) => reset(request));

// A visitor the server's rollout puts in the non-default variant.
const uid = Array.from({ length: 100 }, (_, i) => `user-${i}`).find(
  (u) => bucket("checkout", u, FLAGS.checkout) === "one-page",
)!;

test("the server's variant is the first and only one rendered - no flicker", async ({
  page,
  context,
  request,
}) => {
  await context.addCookies([{ name: "uid", value: uid, url: "http://localhost:4173" }]);
  // Record every value the variant element ever shows, from the first paint.
  await page.addInitScript(() => {
    const seen: string[] = [];
    Object.assign(window, { __variants: seen });
    new MutationObserver(() => {
      const text = document.querySelector("[data-testid=checkout-variant]")?.textContent;
      if (text && seen.at(-1) !== text) seen.push(text);
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  await page.goto("/");
  await expect(page.getByTestId("checkout-variant")).toHaveText("one-page");
  expect(
    await page.evaluate(() => (window as unknown as { __variants: string[] }).__variants),
  ).toEqual(["one-page"]);

  await page.evaluate(() => (window.__pulse as { flush(): Promise<void> }).flush());
  const all = await waitForEvents(request, (e) => e.some((x) => x.kind === "exposure"));
  expect(all.filter((e) => e.kind === "exposure")).toEqual([
    expect.objectContaining({ flag: "checkout", variant: "one-page" }),
  ]);
});

test("a QA override wins and logs no exposure", async ({ page, request }) => {
  await page.goto("/?pulse-flags=checkout:classic");
  await expect(page.getByTestId("checkout-variant")).toHaveText("classic");
  await page.evaluate(() => (window.__pulse as { flush(): Promise<void> }).flush());
  await page.waitForTimeout(300);
  expect(
    (await waitForEvents(request, () => false, 300)).filter((e) => e.kind === "exposure"),
  ).toEqual([]);
});
