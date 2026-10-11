import { expect, test } from "@playwright/test";
import { reset, waitForEvents } from "./helpers.ts";

test.beforeEach(({ request }) => reset(request));

test("a render error shows the boundary's fallback and is reported once, with context", async ({
  page,
  request,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Add to cart/ }).click();
  await page.getByRole("button", { name: "Show recommendations" }).click();
  await expect(page.getByTestId("fallback")).toBeVisible();
  await expect(page.getByTestId("checkout-variant")).toBeVisible(); // the rest of the page lives on
  await page.evaluate(() => (window.__pulse as { flush(): Promise<void> }).flush());

  const all = await waitForEvents(request, (e) => e.some((x) => x.kind === "error"));
  const errors = all.filter((e) => e.kind === "error");
  expect(errors).toHaveLength(1);
  const [error] = errors;
  expect(error).toMatchObject({
    type: "TypeError",
    source: "boundary",
    handled: true,
    fingerprint: expect.stringMatching(/^[0-9a-f]{16}$/),
    componentStack: expect.stringContaining("boundary: recommendations"),
  });
  if (error?.kind !== "error") throw new Error("unreachable");
  expect(error.frames[0]?.file).toContain("/assets/index-");
  expect(error.breadcrumbs.map((b) => b.message)).toContain("[data-pulse=slow-add-to-cart]");
});

test("the same bug in the next deployment has the same fingerprint", async ({ page, request }) => {
  const fingerprints: string[] = [];
  for (const deployment of ["dpl_a", "dpl_b"]) {
    await reset(request, deployment);
    await page.goto("/");
    await expect(page.getByTestId("build")).toHaveText(deployment);
    await page.getByRole("button", { name: "Show recommendations" }).click();
    await page.evaluate(() => (window.__pulse as { flush(): Promise<void> }).flush());
    const all = await waitForEvents(request, (e) => e.some((x) => x.kind === "error"));
    const error = all.find((e) => e.kind === "error");
    if (error?.kind === "error") fingerprints.push(error.fingerprint);
  }
  expect(fingerprints).toHaveLength(2);
  expect(fingerprints[0]).toBe(fingerprints[1]);
});
