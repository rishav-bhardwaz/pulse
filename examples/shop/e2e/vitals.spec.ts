import { expect, test } from "@playwright/test";
import { hide, reset, waitForEvents } from "./helpers.ts";

test.beforeEach(({ request }) => reset(request));

test("Core Web Vitals reach the collector with attribution", async ({ page, request }) => {
  await page.goto("/");
  await expect(page.locator("img.hero")).toBeVisible();
  await page.waitForTimeout(600); // the late banner has shifted the layout
  await page.getByRole("button", { name: /Add to cart/ }).click(); // a 300 ms handler
  await expect(page.getByRole("button", { name: "Add to cart (1)" })).toBeVisible();
  // Event Timing entries arrive after the next paint, and web-vitals processes
  // them when idle: give it a moment before the tab "goes away".
  await page.waitForTimeout(1_000);
  await hide(page);

  const all = await waitForEvents(request, (e) =>
    ["LCP", "INP", "CLS", "FCP", "TTFB"].every((n) =>
      e.some((x) => x.kind === "vital" && x.name === n),
    ),
  );
  const vital = (name: string) => all.find((e) => e.kind === "vital" && e.name === name);

  // Chromium ignores low-entropy images (a flat SVG) as LCP candidates, so the
  // largest element here is the banner's text - attribution names it, either way.
  expect(vital("LCP")).toMatchObject({
    route: "/",
    deployment: "dpl_a",
    attribution: { target: expect.stringMatching(/^#root>main>/) },
  });
  const cls = vital("CLS");
  expect(cls?.kind === "vital" ? cls.value : 0).toBeGreaterThan(0);

  const inp = vital("INP")!;
  expect(inp.kind === "vital" ? inp.value : 0).toBeGreaterThanOrEqual(250);
  expect(inp).toMatchObject({
    rating: expect.stringMatching(/needs-improvement|poor/),
    attribution: { target: expect.stringContaining("button"), interactionType: "pointer" },
  });
  // Long Animation Frames name the script that blocked the interaction.
  expect(inp.kind === "vital" && inp.attribution?.scriptInvoker).toContain("onclick");

  const loaf = all.find((e) => e.kind === "custom" && e.name === "long-animation-frame");
  expect(loaf).toMatchObject({
    route: "/",
    props: { duration: expect.any(Number), scriptUrl: expect.stringContaining("/assets/index-") },
  });
});

test("metrics of a client-side navigation are reported under its route template", async ({
  page,
  request,
}) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Order 42" }).click();
  await expect(page.getByTestId("order")).toHaveText("Order 42");
  await page.getByRole("link", { name: "Home" }).click(); // an interaction on the order page's successor
  await hide(page);
  const all = await waitForEvents(request, (e) =>
    e.some((x) => x.kind === "vital" && x.name === "LCP"),
  );
  // The hard load belongs to "/" even though the tab was on another route when it reported.
  expect(all.filter((e) => e.kind === "vital" && e.name === "LCP").map((e) => e.route)).toContain(
    "/",
  );
  expect(new Set(all.map((e) => e.route))).not.toContain("/orders/42"); // templates, never raw URLs
});
