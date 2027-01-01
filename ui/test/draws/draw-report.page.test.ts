/**
 * A PAGE REPORTS HOW LONG IT TOOK TO DRAW, IN CHROMIUM (HEY-30): the script in the page's head watches its frames from before the first paint, under the policy `ticket:ui` sends, and the hydrated page sends one
 * `POST /api/page-draws` once nothing is loading. The board is a stand-in; the report is read from the request the page makes.
 */
import type { BrowserContext, Page } from "playwright-core";

import { outcomesAnswer } from "../../../src/ticket-mode/outcomes/route.ts";
import { type PageDraw, pageDrawOf } from "../../../src/ticket-mode/page-reports/page-draws.ts";
import { PAGE_NAMES, type PageName } from "../../../src/ticket-mode/page-reports/page-reports.ts";
import { cacheKey } from "../../src/api/session-cache.ts";
import { NOW, outcomesFiles } from "../outcomes/outcomes-stand.ts";
import { DETAIL_KEY, serveResponsive } from "../responsive/responsive-stand.ts";
import { launchBrowser, startSite } from "../site.ts";
import type { SharedSite } from "../site.types.ts";
import type { Appended, DrawGlobal, HeldFrames, Opener } from "./draw-report.page.types.ts";

const shared = {} as SharedSite;
beforeAll(async () => {
  shared.site = await startSite();
  shared.browser = await launchBrowser();
});
afterAll(async () => {
  await shared.browser?.close();
  await shared.site?.stop();
});

/** How long a page may take to draw and say so before a check gives up on it. */
const DRAW_MS = 10_000;
/** How long a check holds a first load's reads, which its draw time cannot be shorter than. */
const HELD_MS = 600;

/** A context over the stand's board as the page at `route` reads it: the reports its pages send, and a way to hold every read until `release`. The holding route is registered after the stand's, so it runs first. */
async function boardFor(route: string) {
  const context = await shared.browser.newContext();
  await serveResponsive(context, route);
  await answerLessonsAndOutcomes(context);
  const gate = heldReads();
  await context.route(/\/api\//, async (call) => {
    await gate.opened();
    return call.fallback();
  });
  const reports = await reportsOf(context);
  return { context, reports, hold: gate.hold, release: gate.release };
}

const json = (body: unknown) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });

/** Answers, in `context`, the two reads the responsive stand has no route for, so that a visit to Lessons or Outcomes draws a kept answer, not a failure the tab does not keep (HEY-215). */
async function answerLessonsAndOutcomes(context: BrowserContext): Promise<void> {
  const files = outcomesFiles();
  await context.route("**/api/lessons", (call) => call.fulfill(json({ repos: [], unreadable: [] })));
  await context.route(/\/api\/outcomes/, (call) => {
    const [, body] = outcomesAnswer({ stateDir: files.stateDir, hostPath: files.hostPath, now: NOW }, new URL(call.request().url()).searchParams);
    return call.fulfill(json(body));
  });
}

/** A gate the reads pass: open until `hold`, and again from `release`. */
function heldReads() {
  let gate = Promise.resolve();
  let openGate: Opener | undefined;
  const hold = (): void => {
    const { promise, resolve }: PromiseWithResolvers<void> = Promise.withResolvers();
    gate = promise;
    openGate = resolve;
  };
  return {
    opened: () => gate,
    hold,
    release: () => openGate?.(),
  };
}

async function reportsOf(context: BrowserContext): Promise<unknown[]> {
  const reports: unknown[] = [];
  await context.route("**/api/page-draws", (call) => {
    reports.push(call.request().postDataJSON());
    return call.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ stored: true }) });
  });
  return reports;
}

/** Waits for the tab of `page` to have kept the plugins, which the sidebar's badge reads on every Settings page. */
const pluginsKept = (page: Page) => page.waitForFunction((key) => sessionStorage.getItem(key) !== null, cacheKey({ name: "here", kind: "local" }, "/api/plugins"), { timeout: DRAW_MS });

/** Waits until a skeleton of `page` is visible, whether or not the page has counted it. */
const skeletonElement = (page: Page) => page.locator('[aria-busy="true"]').first().waitFor({ timeout: DRAW_MS });

/** Run in the page: whether its draw watch has counted a skeleton. */
const hasCountedSkeleton = (): boolean => (globalThis as unknown as DrawGlobal).__atomautDraw.skeleton;

/** Waits until a skeleton of `page` is visible and the page's own draw watch has counted it: reads released between the two are drawn as a navigation that showed none (HEY-665). */
const visibleSkeleton = async (page: Page): Promise<void> => {
  await skeletonElement(page);
  await page.waitForFunction(hasCountedSkeleton, undefined, { timeout: DRAW_MS });
};

/** Run in the page before its own scripts: its frame callbacks, the draw watch's among them, wait until `releaseFrames`. */
function holdFrames(): void {
  const request = globalThis.requestAnimationFrame.bind(globalThis);
  let held: FrameRequestCallback[] | undefined = [];
  globalThis.requestAnimationFrame = (callback) => {
    if (held === undefined) return request(callback);
    held.push(callback);
    return held.length;
  };
  Object.assign(globalThis, {
    releaseFrames: () => {
      const waiting = held ?? [];
      held = undefined;
      for (const callback of waiting) request(callback);
    },
  });
}

describe("a page's report of its draw", () => {
  it("on a tab's first visit names the page, a first load, the time it took and the skeleton it showed", async () => {
    const { context, reports, hold, release } = await boardFor("/settings/plugins");
    const page = await context.newPage();
    hold();
    await page.goto(`${shared.site.origin}/settings/plugins`);
    await visibleSkeleton(page);
    await page.waitForTimeout(HELD_MS);
    expect(reports).toEqual([]);
    release();
    const report = await reportNumber(reports, 1, page);
    expect(report).toEqual({ page: "Plugins", kind: "first-load", ms: report.ms, skeleton: true });
    expect(report.ms).toBeGreaterThanOrEqual(HELD_MS);
    expect(report.ms).toBeLessThan(DRAW_MS);
    await page.waitForTimeout(HELD_MS);
    expect(reports).toHaveLength(1);
    await context.close();
  });

  it("after a click in the sidebar names a navigation that showed no skeleton, drawn from what the tab kept while every read is held", async () => {
    const { context, reports, hold } = await boardFor("/settings/machine");
    const page = await context.newPage();
    await page.goto(`${shared.site.origin}/settings/machine`);
    expect(await reportNumber(reports, 1, page)).toMatchObject({ page: "Settings, Machine", kind: "first-load" });
    await pluginsKept(page);
    hold();
    await page.getByRole("link", { name: /^Plugins/ }).first().click();
    const report = await reportNumber(reports, 2, page);
    expect(report).toEqual({ page: "Plugins", kind: "navigation", ms: report.ms, skeleton: false });
    expect(report.ms).toBeLessThan(DRAW_MS);
    await context.close();
  });

  it("names a first visit to a section the tab has not read a first load, and a second visit, with every read held, a navigation (HEY-215)", async () => {
    const { context, reports, hold, release } = await boardFor("/tickets");
    const page = await context.newPage();
    await page.goto(`${shared.site.origin}/tickets`);
    expect(await reportNumber(reports, 1, page)).toMatchObject({ page: "Tickets", kind: "first-load" });
    hold();
    await page.goto(`${shared.site.origin}/lessons`);
    await visibleSkeleton(page);
    release();
    const first = await reportNumber(reports, 2, page);
    expect(first).toEqual({ page: "Lessons", kind: "first-load", ms: first.ms, skeleton: true });
    hold();
    await page.goto(`${shared.site.origin}/lessons`);
    const second = await reportNumber(reports, 3, page);
    expect(second).toEqual({ page: "Lessons", kind: "navigation", ms: second.ms, skeleton: false });
    release();
    await context.close();
  });

  it("names a first visit a first load with its skeleton, though the page's watch has not run when the skeleton is first visible (HEY-665)", async () => {
    const { context, reports, hold, release } = await boardFor("/tickets");
    const page = await context.newPage();
    await page.goto(`${shared.site.origin}/tickets`);
    await reportNumber(reports, 1, page);
    await page.addInitScript(holdFrames);
    hold();
    await page.goto(`${shared.site.origin}/lessons`);
    await skeletonElement(page);
    expect(await page.evaluate(hasCountedSkeleton), "CONTROL: the skeleton is visible and the page has not counted it").toBe(false);
    await page.evaluate((afterMs) => {
      setTimeout((globalThis as unknown as HeldFrames).releaseFrames, afterMs);
    }, HELD_MS);
    await visibleSkeleton(page);
    release();
    const report = await reportNumber(reports, 2, page);
    expect(report).toEqual({ page: "Lessons", kind: "first-load", ms: report.ms, skeleton: true });
    await context.close();
  });

  it("names a second visit to Outcomes, with every read held, a navigation that showed no skeleton (HEY-215)", async () => {
    const { context, reports, hold, release } = await boardFor("/outcomes");
    const page = await context.newPage();
    await page.goto(`${shared.site.origin}/outcomes`);
    expect(await reportNumber(reports, 1, page)).toMatchObject({ page: "Outcomes", kind: "first-load" });
    hold();
    await page.goto(`${shared.site.origin}/outcomes`);
    const second = await reportNumber(reports, 2, page);
    expect(second).toEqual({ page: "Outcomes", kind: "navigation", ms: second.ms, skeleton: false });
    release();
    await context.close();
  });

  const ROUTES: Readonly<Record<PageName, string>> = {
    Tickets: "/tickets", Runs: "/runs", "Run detail": `/runs/${DETAIL_KEY}`, Outcomes: "/outcomes", Lessons: "/lessons",
    "Settings, Models": "/settings/models", "Settings, Workers": "/settings/workers", "Settings, Machine": "/settings/machine", Plugins: "/settings/plugins",
  };

  it.each(PAGE_NAMES.map((name) => [name, ROUTES[name]] as const))("comes from %s once it has drawn: no page is left loading for good", async (name, route) => {
    const { context, reports } = await boardFor(route);
    const page = await context.newPage();
    await page.goto(`${shared.site.origin}${route}`);
    const report = await reportNumber(reports, 1, page);
    expect([report.page, report.kind]).toEqual([name, "first-load"]);
    expect(report.ms).toBeLessThan(DRAW_MS);
    await context.close();
  });
});

/** Whether the draw watch of the Plugins page, once drawn at `viewport`, finds something loading after `html` is appended to the element `into` selects. */
async function isBusyAfterAppending({ viewport, into, html }: Appended): Promise<boolean> {
  const route = "/settings/plugins";
  const sized = await shared.browser.newContext({ viewport });
  await serveResponsive(sized, route);
  await answerLessonsAndOutcomes(sized);
  const sizedReports = await reportsOf(sized);
  const page = await sized.newPage();
  await page.goto(`${shared.site.origin}${route}`);
  await reportNumber(sizedReports, 1, page);
  const busy = await page.evaluate(
    ([target, markup]) => {
      const host = document.querySelector(target as string);
      if (host === null) throw new Error(`expected ${target} on the page, and there is none`);
      host.insertAdjacentHTML("beforeend", markup as string);
      const added = host.lastElementChild;
      if (added === null) throw new Error("expected the markup just added, and there is none");
      const draw = (globalThis as unknown as DrawGlobal).__atomautDraw;
      const result = draw.busy();
      added.remove();
      return result;
    },
    [into, html],
  );
  await sized.close();
  return busy;
}

/** The report number `count` of `reports`, once it has come to `page`, checked as `ticket:ui` checks it. */
async function reportNumber(reports: readonly unknown[], count: number, page: Page): Promise<PageDraw> {
  const deadline = Date.now() + DRAW_MS;
  while (reports.length < count && Date.now() < deadline) await page.waitForTimeout(20);
  const report = pageDrawOf(reports[count - 1]);
  if (typeof report === "string") throw new TypeError(`report ${count}: ${report} (${reports.length} came)`);
  return report;
}

describe("which skeletons the draw report counts as showing", () => {
  const DESKTOP = { width: 1280, height: 800 };
  const TABLET = { width: 1024, height: 768 };

  it("does not count a skeleton inside the hidden page wrapper", async () => {
    expect(await isBusyAfterAppending({ viewport: DESKTOP, into: "body", html: '<div class="shell-page" hidden><div aria-busy="true">loading</div></div>' })).toBe(false);
  });

  it("does not count a skeleton in the sidebar's middle at 1024px, and counts one drawn in the main column", async () => {
    expect(await isBusyAfterAppending({ viewport: TABLET, into: ".sidebar-middle", html: '<div aria-busy="true">loading</div>' })).toBe(false);
    expect(await isBusyAfterAppending({ viewport: TABLET, into: ".shell-main", html: '<div aria-busy="true">loading</div>' })).toBe(true);
  });

  it("counts a visible skeleton, and not one with visibility hidden", async () => {
    expect(await isBusyAfterAppending({ viewport: DESKTOP, into: ".shell-main", html: '<div aria-busy="true">loading</div>' })).toBe(true);
    expect(await isBusyAfterAppending({ viewport: DESKTOP, into: ".shell-main", html: '<div aria-busy="true" style="visibility: hidden">loading</div>' })).toBe(false);
  });
});
