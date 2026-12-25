/**
 * The page's clock is Playwright's, so the minute that makes an update Slow passes at once.
 * The Tickets page reads the writer's requests too, so its stand answers them.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BrowserContext, Page } from "playwright-core";
import type { QueueView } from "../../src/api/types.ts";
import { ticketsBoardStand } from "../fixtures.ts";
import type { Stand } from "../fixtures.types.ts";
import { serveInstance } from "../instance-routes.ts";
import { withWriter } from "../new-ticket/new-ticket-stand.ts";
import { runsStand } from "../runs/runs-stand.ts";
import { overflowProblem, SCREENS } from "../screenshots.ts";
import { launchBrowser, startSite, UI_ROOT } from "../site.ts";
import type { SharedSite } from "../site.types.ts";

const shared = {} as SharedSite;
beforeAll(async () => {
  shared.site = await startSite();
  shared.browser = await launchBrowser();
});
afterAll(async () => {
  await shared.browser?.close();
  await shared.site?.stop();
});

const CAPTURES = join(UI_ROOT, "captures", "updating");
const NOTE = { target: "v0.280.0", deadline: new Date(2026, 9, 24, 14, 30).getTime(), finishing: 3, forced: false, stopped: 0 };
const NORMAL = { version: "v0.273.0", note: null, next: "v0.280.0" };
const BREAKING = { version: "v0.273.0", note: NOTE, next: null };
const BACK = { version: "v0.280.0", note: null, next: null };

type Opened = Readonly<{ page: Page; context: BrowserContext; link: ReturnType<typeof linkOf> }>;

/**
 * The Tickets page open on `update`, at `width`, with the clock the test drives, once its sidebar has the instance's counts.
 * The sidebar's count is in the page at every width; the top bar leaves it out at 1024px and below.
 * @param update the update the instance is on
 * @param width the viewport's width in pixels
 * @param path the page to open, Tickets by default
 */
async function openOn(update: object, width: number, path = "/tickets"): Promise<Opened> {
  const { link, stand } = instance(update);
  const context = await shared.browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 } });
  await serveInstance(context, { stand });
  const page = await context.newPage();
  await page.clock.install({ time: new Date(2026, 9, 24, 14, 0) });
  await page.goto(`${shared.site.origin}${path}`);
  await page.locator(".nav-count").filter({ hasText: "37" }).waitFor({ state: "attached" });
  return { page, context, link };
}

/**
 * The instance the page is left open on: the Tickets board's, whose queue says `update` and whose service answers 503 while its link is stopped.
 * @param update the update the queue says the instance is on
 */
function instance(update: object) {
  const link = linkOf(update);
  const base = ticketsBoardStand();
  const answers = base.instances!.personal;
  const live = { ...answers };
  Object.defineProperties(live, {
    queue: { enumerable: true, get: () => ({ ...answers.queue, update: link.update() }) },
    queueFails: { enumerable: true, get: () => (link.down() ? { status: 503, error: "service unavailable" } : undefined) },
  });
  return { link, stand: { ...base, instances: { personal: live } } satisfies Stand };
}

/**
 * The page's way to the instance, up on `update` at first: `stop` takes the service down, and `startOn` brings it back on another version.
 * @param update the update the service is on at first
 */
function linkOf(update: object) {
  const state = { down: false, update };
  return {
    stop: () => { state.down = true; },
    startOn: (next: object) => { state.down = false; state.update = next; },
    update: () => state.update,
    down: () => state.down,
  };
}

const title = (page: Page) => page.getByRole("heading", { level: 1 });
const fits = (page: Page) => page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));

/**
 * The service goes down and the page finds it.
 * @param opened the page and its way to the instance
 * @param opened.page the page that is open
 * @param opened.link the way to the instance
 */
async function goDown({ page, link }: Opened): Promise<void> {
  link.stop();
  await runFor(page, 5000);
  await page.locator(".updating-card").waitFor();
}

/**
 * Lets the page's polls run for `ms` of its clock, a second at a time, so each read settles before the next timer.
 * @param page the page whose clock runs
 * @param ms how long to run, in milliseconds of the page's clock
 */
async function runFor(page: Page, ms: number): Promise<void> {
  for (let elapsed = 0; elapsed < ms; elapsed += 1000) {
    await page.clock.runFor(1000);
    await page.waitForTimeout(20);
  }
}

/**
 * The service answers again on the new version, and the page shows Back.
 * @param opened the page and its way to the instance
 * @param opened.page the page that is open
 * @param opened.link the way to the instance
 */
async function comeBack({ page, link }: Opened): Promise<void> {
  link.startOn(BACK);
  await runFor(page, 6000);
  await title(page).filter({ hasText: "Updated to v0.280" }).waitFor();
}

type Stage = Readonly<{ name: string; update: object; drive: (opened: Opened) => Promise<void>; heading: string }>;
/**
 * The four Updating screens and how each is reached.
 * The page's clock is Playwright's, so the minute that makes the update Slow passes at once.
 */
const STAGES: readonly Stage[] = [
  { name: "updating", update: NORMAL, heading: "Updating Atomaut", drive: goDown },
  { name: "updating-breaking", update: BREAKING, heading: "Updating Atomaut", drive: goDown },
  {
    name: "updating-slow", update: NORMAL, heading: "Still updating",
    drive: async (opened) => {
      await goDown(opened);
      await opened.page.clock.fastForward(61_000);
      await title(opened.page).filter({ hasText: "Still updating" }).waitFor();
    },
  },
  {
    name: "updating-back", update: NORMAL, heading: "Updated to v0.280",
    drive: async (opened) => {
      await goDown(opened);
      await comeBack(opened);
    },
  },
];

describe("the four Updating screens, in Chromium", () => {
  it.each(STAGES)("$name fits at 1440px and at 390px, with the card the board draws", async (stage) => {
    mkdirSync(CAPTURES, { recursive: true });
    for (const screen of SCREENS) {
      const opened = await openOn(stage.update, screen.width);
      try {
        await assertStageCardThenCapture(opened, stage, screen);
      } finally {
        await opened.context.close();
      }
    }
  });

  it("keeps the sidebar as it was, with the pill amber while updating and green when back", async () => {
    const opened = await openOn(NORMAL, 1440);
    expect(await opened.page.locator(".pill").textContent()).toBe("Connected");
    await goDown(opened);
    expect(await opened.page.locator(".pill").textContent()).toBe("Updating");
    expect(await opened.page.locator(".pill").evaluate((pill) => getComputedStyle(pill).color)).toBe("rgb(227, 179, 65)");
    expect(await opened.page.locator(".nav-count").first().textContent()).toBe("37");
    await comeBack(opened);
    expect(await opened.page.locator(".pill").textContent()).toBe("Connected");
    expect(await opened.page.getByRole("link", { name: "Back to Tickets" }).getAttribute("href")).toBe("/tickets");
    await opened.context.close();
  });

  it("keeps the top bar and the tab bar on a phone while updating, and its way back is a 44px link (A11-427)", async () => {
    const opened = await openOn(NORMAL, 390);
    await goDown(opened);
    const shown = (selector: string) => opened.page.locator(selector).evaluate((element) => element.checkVisibility());
    expect(await shown("aside[aria-label=Atomaut]")).toBe(true);
    expect(await shown(".tabs")).toBe(true);
    expect(await opened.page.locator(".pill").textContent()).toBe("Updating");
    await comeBack(opened);
    const back = await opened.page.getByRole("link", { name: "Back to Tickets" }).boundingBox();
    expect(back?.height).toBe(44);
    expect(await opened.page.locator(".updating-card button").evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().height).filter((height) => height < 44))).toEqual([]);
    await opened.context.close();
  });

  it("reloads the page onto the new version five seconds after Back", async () => {
    const opened = await openOn(NORMAL, 1440);
    await goDown(opened);
    await comeBack(opened);
    const loads = opened.page.waitForEvent("load");
    await opened.page.clock.runFor(5000);
    await loads;
    await opened.page.locator(".nav-count").filter({ hasText: "37" }).waitFor();
    expect(await opened.page.locator(".updating-card").count()).toBe(0);
    await opened.context.close();
  });
});

describe("the drain banner, in Chromium", () => {
  const PAGES = [
    { name: "tickets-draining", path: "/tickets", ready: (page: Page) => page.getByRole("heading", { level: 1, name: "Tickets" }).waitFor() },
    { name: "runs-draining", path: "/runs", ready: (page: Page) => page.locator(".run-row").first().waitFor() },
  ] as const;

  async function drainingOn(path: string, width: number): Promise<{ page: Page; context: BrowserContext }> {
    const stand = path === "/runs" ? runsStand() : (withWriter({ stand: ticketsBoardStand() }).stand as Stand);
    const connection = Object.keys(stand.instances!)[0];
    const answers = stand.instances![connection];
    const queue = { ...answers.queue, update: BREAKING } as unknown as QueueView;
    const context = await shared.browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 } });
    await context.addInitScript(() => localStorage.setItem("ticket-mode.open", '["Backlog"]'));
    await serveInstance(context, { stand: { ...stand, instances: { [connection]: { ...answers, queue } } } });
    const page = await context.newPage();
    await page.goto(`${shared.site.origin}${path}`);
    return { page, context };
  }

  it.each(PAGES)("$name fits at 1440px and at 390px, with the amber banner above the header", async (drained) => {
    mkdirSync(CAPTURES, { recursive: true });
    for (const screen of SCREENS) {
      const { page, context } = await drainingOn(drained.path, screen.width);
      try {
        await assertDrainBannerThenCapture(page, drained, screen);
      } finally {
        await context.close();
      }
    }
  });
});

async function assertStageCardThenCapture(opened: Opened, { name, drive, heading }: Stage, screen: (typeof SCREENS)[number]): Promise<void> {
  await drive(opened);
  expect(await title(opened.page).textContent()).toBe(heading);
  const card = await opened.page.locator(".updating-card").boundingBox();
  expect(card?.width).toBe(Math.min(520, screen.width - 48));
  expect(overflowProblem({ route: `/tickets (${name})`, width: screen.width, ...(await fits(opened.page)) })).toBeNull();
  await opened.page.evaluate(() => document.fonts.ready.then(() => undefined));
  writeFileSync(join(CAPTURES, `${name}-${screen.width}x${screen.height}.png`), await opened.page.screenshot({ fullPage: true }));
}

type Drained = Readonly<{ name: string; path: string; ready: (page: Page) => Promise<void> }>;

async function assertDrainBannerThenCapture(page: Page, { name, path, ready }: Drained, screen: (typeof SCREENS)[number]): Promise<void> {
  await ready(page);
  const banner = page.locator(".drain-banner");
  expect(await banner.textContent()).toBe("Updating to v0.280 (breaking): no new runs start; 3 runs finishing; forced at 14:30");
  expect(await banner.evaluate((element) => { const style = getComputedStyle(element); return [style.backgroundColor, style.borderTopColor, style.color, style.borderTopLeftRadius]; })).toEqual(["rgb(26, 22, 8)", "rgb(90, 74, 26)", "rgb(240, 217, 138)", "8px"]);
  expect(await page.locator(".drain-banner-dot").evaluate((dot) => getComputedStyle(dot).backgroundColor)).toBe("rgb(227, 179, 65)");
  const [bannerBox, headingBox] = await Promise.all([banner.boundingBox(), page.getByRole("heading", { level: 1 }).boundingBox()]);
  expect(bannerBox!.y).toBeLessThan(headingBox!.y);
  expect(overflowProblem({ route: `${path} (${name})`, width: screen.width, ...(await fits(page)) })).toBeNull();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  writeFileSync(join(CAPTURES, `${name}-${screen.width}x${screen.height}.png`), await page.screenshot({ fullPage: true }));
}
