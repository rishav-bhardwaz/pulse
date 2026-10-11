import { expect, test } from "@playwright/test";
import { deploy, reset, waitForEvents } from "./helpers.ts";

test.beforeEach(({ request }) => reset(request));

test("after a deploy, the next navigation is a full page load onto the new build", async ({
  page,
  request,
}) => {
  await page.goto("/");
  await expect(page.getByTestId("build")).toHaveText("dpl_a");
  await page.evaluate(() => Object.assign(window, { __sameDocument: true }));

  // Before any deploy, navigation stays client-side.
  await page.getByRole("link", { name: "Order 42" }).click();
  await expect(page.getByTestId("order")).toBeVisible();
  expect(await page.evaluate(() => "__sameDocument" in window)).toBe(true);

  await deploy(request);
  // The tab comes back to the foreground and asks the version endpoint.
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await waitForEvents(request, (e) => e.some((x) => x.kind === "skew" && x.action === "detected"));

  await page.getByRole("link", { name: "Home" }).click();
  await expect(page.getByTestId("build")).toHaveText("dpl_b");
  expect(await page.evaluate(() => "__sameDocument" in window)).toBe(false);
  await expect(page).toHaveURL(/\/$/);
});

test("a chunk deleted by a deploy is recovered from by one reload, not an error page", async ({
  page,
  request,
}) => {
  await page.goto("/");
  await expect(page.getByTestId("build")).toHaveText("dpl_a");
  await deploy(request); // dpl_a's Settings chunk is gone from the server now

  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page.getByTestId("settings")).toBeVisible();
  await expect(page.getByTestId("build")).toHaveText("dpl_b");
  await expect(page).toHaveURL(/\/settings$/);

  const all = await waitForEvents(request, (e) =>
    e.some((x) => x.kind === "skew" && x.action === "reload"),
  );
  const skew = all.filter((e) => e.kind === "skew").map((e) => e.kind === "skew" && e.action);
  expect(skew).toEqual(["chunk_error", "reload"]);
});
