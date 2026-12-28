import type { BrowserContext, Page } from "playwright-core";

import { serveInstance } from "./instance-routes.ts";
import type { Seen } from "./return-visit.page.types.ts";
import type { SkeletonGlobal } from "./return-visit.page.types.ts";
import { runsStand } from "./runs/runs-stand.ts";
import { launchBrowser, startSite } from "./site.ts";
import type { SharedSite } from "./site.types.ts";

const shared = {} as SharedSite;
beforeAll(async () => {
  shared.site = await startSite();
  shared.browser = await launchBrowser();
});
afterAll(async () => {
  await shared.browser?.close();
  await shared.site?.stop();
});

/** How long a page may take to draw before the check gives up on it. */
const DRAW_MS = 10_000;

/**
 * Counts every frame of every page of `context` that shows a skeleton a person can see (one with a box, not hidden: the rule of the draw report in `Shell.astro`), and collects the errors `page`'s code throws or logs: a response the stand-in answers with a failure is not one.
 * @param context the browser context whose pages are counted
 * @param page the page whose errors are collected
 */
async function watch(context: BrowserContext, page: Page): Promise<Seen> {
  await context.addInitScript(() => {
    const seen = { frames: 0 };
    Object.assign(globalThis, { skeletonFrames: seen });
    const frame = () => {
      if ([...document.querySelectorAll('[aria-busy="true"]')].some((element) => element.checkVisibility({ visibilityProperty: true, checkVisibilityCSS: true }))) seen.frames += 1;
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) errors.push(message.text());
  });
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });
  return { skeletonFrames: () => page.evaluate(() => (globalThis as unknown as SkeletonGlobal).skeletonFrames.frames), errors };
}

describe("a page the tab has drawn before", () => {
  it("draws its last runs while every read is held, with no frame of skeleton and no hydration error", async () => {
    const context = await shared.browser.newContext();
    await serveInstance(context, { stand: runsStand() });
    const reads = { held: false };
    await context.route(/\/api\//, (route) => (reads.held ? undefined : route.fallback()));
    const page = await context.newPage();
    const seen = await watch(context, page);
    await page.goto(`${shared.site.origin}/runs`);
    await page.locator(".run-row").first().waitFor({ timeout: DRAW_MS });
    reads.held = true;
    await page.goto(`${shared.site.origin}/settings/workers`);
    await page.goto(`${shared.site.origin}/runs`);
    await page.locator(".run-row").first().waitFor({ timeout: DRAW_MS });
    expect(await seen.skeletonFrames()).toBe(0);
    expect(seen.errors).toEqual([]);
    await context.close();
  });

  it("draws the skeleton on the tab's first visit, while nothing is kept", async () => {
    const context = await shared.browser.newContext();
    await serveInstance(context, { stand: runsStand(), hold: true });
    const page = await context.newPage();
    const seen = await watch(context, page);
    await page.goto(`${shared.site.origin}/runs`);
    await page.getByRole("status", { name: "Loading runs" }).waitFor({ timeout: DRAW_MS });
    expect(await seen.skeletonFrames()).toBeGreaterThan(0);
    await context.close();
  });

  it("stops counting the skeleton's frames once it is visibility hidden", async () => {
    const context = await shared.browser.newContext();
    await serveInstance(context, { stand: runsStand(), hold: true });
    const page = await context.newPage();
    const seen = await watch(context, page);
    await page.goto(`${shared.site.origin}/runs`);
    await page.getByRole("status", { name: "Loading runs" }).waitFor({ timeout: DRAW_MS });
    await page.addStyleTag({ content: '[aria-busy="true"] { visibility: hidden !important; }' });
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    const counted = await seen.skeletonFrames();
    await page.evaluate(() => new Promise((done) => setTimeout(done, 200)));
    expect(await seen.skeletonFrames()).toBe(counted);
    await context.close();
  });
});
