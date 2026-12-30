import { readFileSync } from "node:fs";

import type { BrowserContext, Locator, Page } from "playwright-core";

import { compareCodeUnits } from "../../src/lib/code-unit-order.ts";
import { pngSize } from "../../src/ticket-mode/ui-server/capture.ts";
import { boardSizedStand, OTHER, PERSONAL, ticket } from "./fixtures.ts";
import type { Stand } from "./fixtures.types.ts";
import { config, HERE, queueOf } from "./fixtures/stand-defaults.ts";
import { serveInstance } from "./instance-routes.ts";
import type { Serving } from "./instance-routes.types.ts";
import { captureScreens, look, SCREENS, SCREENSHOT_DIR } from "./screenshots.ts";
import type { Headline, HeldPage, PageAsked, ScriptHold } from "./shell.page.types.ts";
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

/** An instance with two connections, tickets in two projects and three runs running. */
const STAND: Stand = {
  connections: [HERE, PERSONAL],
  instances: {
    here: {
      config: config(),
      tickets: [
        ticket({ key: "A11-1", project: "a11ign", goals: ["Fleet"] }), ticket({ key: "A11-2", project: "a11ign", goals: ["Clean boundaries"] }), ticket({ key: "A11-3", project: "a11ign" }),
        ticket({ key: "A11-4", project: "agent-org", goals: ["Fleet"] }), ticket({ key: "A11-5", project: "agent-org", assignee: OTHER }),
      ],
      queue: queueOf("running", "running", "running", "queued", "finished"),
    },
    personal: { config: config(), tickets: [ticket({ key: "A11-9", project: "elsewhere" })], queue: queueOf("queued") },
  },
};

const DEFAULT_SERVING: Serving = { stand: STAND };

const ROUTES = [
  { path: "/tickets", h1: "Tickets", title: "Atomaut: Tickets", current: ["Tickets"] },
  { path: "/runs", h1: "Runs", title: "Atomaut: Runs", current: ["Runs"] },
  { path: "/runs/A11-1", h1: "A11-1", title: "Atomaut: Run detail", current: ["Runs"] },
  { path: "/settings/models", h1: "Settings", title: "Atomaut: Settings, Models", current: ["Models", "Settings"] },
  { path: "/settings/workers", h1: "Settings", title: "Atomaut: Settings, Workers", current: ["Workers", "Settings"] },
  { path: "/settings/machine", h1: "Settings", title: "Atomaut: Settings, Machine", current: ["Machine", "Settings"] },
  { path: "/settings/plugins", h1: "Plugins", title: "Atomaut: Plugins", current: ["Plugins", "Settings"] },
] as const;

/**
 * How long a page may take to hydrate before the check gives up on it.
 * What the page draws only then is waited for, not read once: a run's heading and title, the sidebar's marks, which can come after them, and the sidebar itself, drawn again when the connections arrive.
 */
const HYDRATION_MS = 10_000;

async function assertNamesRunOnceReleased(page: Page, hold: ScriptHold): Promise<void> {
  await sidebarOf(page).waitFor();
  await expect.poll(hold.held, { timeout: HYDRATION_MS }).toBeGreaterThan(0);
  expect(await headingOf(page)).toBe("Runs");
  expect(await page.title()).toBe("Atomaut: Runs");
  hold.release();
  await expectSettled(page, { h1: "A11-1", title: "Atomaut: Run detail" });
}

async function assertSendsOn(from: string, to: string): Promise<void> {
  const { page, context } = await open(from);
  await expectLandedOn(page, to);
  await sidebarOf(page).waitFor();
  await context.close();
}

/**
 * A page of a new context at `width`, its instance calls answered by `serving`. Returns the page and the paths of the calls.
 * @param path the address the page opens at
 * @param serving the stand that answers the instance's calls
 * @param width the viewport's width in pixels
 */
async function open(path: string, serving: Serving = DEFAULT_SERVING, width = 1440): Promise<PageAsked> {
  const context = await shared.browser.newContext({ viewport: { width, height: 900 } });
  const asked = await serveInstance(context, serving);
  const page = await context.newPage();
  await page.goto(`${shared.site.origin}${path}`);
  return { page, asked, context };
}

/**
 * A page of a new context whose scripts are held, so it can be read before the island hydrates.
 * @param path the address the page opens at
 */
async function openWithHeldScripts(path: string): Promise<HeldPage> {
  const context = await shared.browser.newContext({ viewport: { width: 1440, height: 900 } });
  await serveInstance(context, { stand: STAND });
  const hold = await holdScripts(context);
  const page = await context.newPage();
  await page.goto(`${shared.site.origin}${path}`);
  return { page, context, hold };
}

/**
 * Holds every script of the build until `release`, so the page can be read before its island hydrates. Registered after `serveInstance`, so it runs first and `fallback` hands the request on to it.
 * @param context the browser context whose scripts are held
 */
async function holdScripts(context: BrowserContext): Promise<ScriptHold> {
  let held = 0;
  const { promise: released, resolve: release }: PromiseWithResolvers<void> = Promise.withResolvers();
  await context.route("**/_astro/*.js", async (route) => {
    held += 1;
    await released;
    return route.fallback();
  });
  return { release, held: () => held };
}

/**
 * The text of the page's level-1 heading, read now.
 * @param page the page whose heading is read
 */
const headingOf = (page: Page): Promise<string | null> => page.getByRole("heading", { level: 1 }).textContent();

/**
 * Waits until the page's level-1 heading reads `h1` and its document title is `title`, and fails with the text it saw. A one-shot read of either races the island. A route such as `/runs/<key>` is served as the runs page, so its heading and title name the run only once the island has hydrated.
 * @param page the page to wait on
 * @param expected the heading and title to wait for
 * @param expected.h1 the text the level-1 heading reads
 * @param expected.title the document title
 */
async function expectSettled(page: Page, { h1, title }: Headline): Promise<void> {
  await expect.poll(() => headingOf(page), { timeout: HYDRATION_MS }).toBe(h1);
  await expect.poll(() => page.title(), { timeout: HYDRATION_MS }).toBe(title);
}

/**
 * Waits until the address of `page`, past its origin, reads `address`, and fails with the address it stayed at.
 * @param page the page whose address is read
 * @param address the path, query and hash it must read
 */
async function expectLandedOn(page: Page, address: string): Promise<void> {
  await expect.poll(() => { const url = new URL(page.url()); return `${url.pathname}${url.search}${url.hash}`; }, { timeout: HYDRATION_MS }).toBe(address);
}

/**
 * Waits until the instance switcher of `page` has the personal instance chosen, and fails with the one it has.
 * @param page the page whose switcher is read
 */
async function expectChosenInstance(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => (document.querySelector("select") as HTMLSelectElement | null)?.value), { timeout: HYDRATION_MS }).toBe("personal");
}

const sidebarOf = (page: Page): Locator => page.getByRole("complementary", { name: "Atomaut" });
/**
 * The text of every link the sidebar marks as the current page, number badges dropped. The marks are drawn as the island hydrates, which can end after the heading and title settle, so they are waited for, not read once.
 * @param page the page whose sidebar is read
 */
const currentItems = (page: Page): Promise<string[]> => sidebarOf(page).locator("[aria-current=page]").evaluateAll((elements) => elements.filter((element) => element.checkVisibility()).map((element) => (element.textContent ?? "").replace(/\d+$/, "")));

/**
 * The current items of the sidebar, sorted by code unit.
 * @param page the page whose sidebar is read
 */
const sortedCurrentItems = async (page: Page): Promise<string[]> => {
  const items = await currentItems(page);
  return items.toSorted(compareCodeUnits);
};

describe("every route renders inside the shell", () => {
  it.each(ROUTES)("$path: the sidebar, the page's heading, its title, and the active items marked", async ({ path, h1, title, current }) => {
    const { page, context } = await open(path);
    await sidebarOf(page).waitFor();
    await expectSettled(page, { h1, title });
    await expect.poll(() => sortedCurrentItems(page), { timeout: HYDRATION_MS }).toEqual([...current].toSorted(compareCodeUnits));
    await context.close();
  });

  it("names the run once the island hydrates, though the page was served as the runs list", async () => {
    const { page, context, hold } = await openWithHeldScripts("/runs/A11-1");
    try {
      await assertNamesRunOnceReleased(page, hold);
    } finally {
      hold.release();
      await context.close();
    }
  });

  it("sends / to Tickets and /settings to Models", async () => {
    for (const [from, to] of [["/", "/tickets"], ["/settings", "/settings/models"]] as const) await assertSendsOn(from, to);
  });

  it("keeps ?connection= and the hash when it sends / on, so a link to an instance still opens on it", async () => {
    const { page, context } = await open("/?connection=personal#A11-9");
    await expectLandedOn(page, "/tickets?connection=personal#A11-9");
    await expectChosenInstance(page);
    await context.close();
  });

  it.each([
    ["a run's card", "/?connection=personal#run-A11-9", "/runs/A11-9?connection=personal"],
    ["a request's card", "/?connection=personal#writer-w1", "/tickets?connection=personal"],
    ["the Settings page", "/?connection=personal#/settings", "/settings/models?connection=personal"],
    ["the instance alone", "/?connection=personal", "/tickets?connection=personal"],
  ])("A11-202: an old board link to %s, opened at /, lands on its new page with the instance it names chosen", async (_what, old, landing) => {
    const { page, context } = await open(old);
    await expectLandedOn(page, landing);
    await expectChosenInstance(page);
    await context.close();
  });

  it("sends the root page by its file name to Tickets too", async () => {
    const { page, context } = await open("/index.html");
    await expectLandedOn(page, "/tickets");
    await context.close();
  });
});

describe("the sidebar over a stand-in instance", () => {
  it("shows the counts, the projects and the goals of the tickets assigned to you", async () => {
    const { page, context } = await open("/tickets");
    const sidebar = sidebarOf(page);
    await sidebar.getByRole("button", { name: /^a11ign/ }).waitFor();
    expect(await sidebar.getByRole("link", { name: /Tickets/ }).textContent()).toBe("Tickets3");
    expect(await sidebar.getByRole("link", { name: /Runs/ }).textContent()).toBe("Runs3");
    expect(await sidebar.getByRole("button", { name: "Notifications, 0" }).count()).toBe(1);
    const buttonTexts = await sidebar.getByRole("button").allTextContents();
    expect(buttonTexts.slice(1)).toEqual(["a11ign3", "agent-org1", "All goals3", "Clean boundaries1", "Fleet1", "(no Goal)1"]);
    expect(await sidebar.getByRole("status").filter({ hasText: "Connected" }).count()).toBe(1);
    await context.close();
  });

  it("moves its requests to the other instance on a switch, and keeps the choice on the next page", async () => {
    const { page, asked, context } = await open("/tickets");
    const select = page.getByLabel("Instance");
    await select.selectOption("personal");
    await page.getByRole("button", { name: /^elsewhere/ }).waitFor();
    expect(asked).toEqual(expect.arrayContaining(["/c/here/api/queue", "/c/personal/api/config", "/c/personal/api/tickets", "/c/personal/api/queue"]));
    await page.getByRole("link", { name: /Runs/ }).click();
    await page.waitForURL("**/runs");
    await page.getByRole("heading", { level: 1 }).waitFor();
    await page.waitForFunction(() => (document.querySelector("select") as HTMLSelectElement | null)?.value === "personal");
    const ofTheService = new Set(["/api/health", "/api/page-draws"]);
    const afterConnections = () => asked.slice(asked.lastIndexOf("/api/connections") + 1).filter((path) => !ofTheService.has(path));
    await expect.poll(() => afterConnections().length, { timeout: HYDRATION_MS }).toBeGreaterThan(0);
    const afterNavigation = afterConnections();
    expect(afterNavigation.every((path) => path.startsWith("/c/personal/api/"))).toBe(true);
    await context.close();
  });

  it("makes every request to its own origin, and loads both self-hosted fonts", async () => {
    const { page, context } = await open("/tickets");
    const requested: string[] = [];
    page.on("request", (request) => {
      requested.push(request.url());
    });
    await page.reload();
    await page.waitForLoadState("networkidle");
    const loaded = await page.evaluate(async () => {
      const inter = await document.fonts.load('1em "Inter Variable"');
      const mono = await document.fonts.load('1em "JetBrains Mono Variable"');
      return { inter: inter.length, mono: mono.length };
    });
    expect(loaded.inter).toBeGreaterThan(0);
    expect(loaded.mono).toBeGreaterThan(0);
    expect(requested.filter((url) => !url.startsWith(`${shared.site.origin}/`))).toEqual([]);
    expect(requested.some((url) => /inter-.*\.woff2$/.test(url))).toBe(true);
    expect(requested.some((url) => /jetbrains-mono-.*\.woff2$/.test(url))).toBe(true);
    await context.close();
  });
});

const boxes = async (page: Page) => {
  await page.waitForFunction(() => document.querySelector("select")?.disabled === false);
  const aside = await sidebarOf(page).boundingBox();
  const main = await page.getByRole("main").boundingBox();
  return { aside, main };
};

describe("the breakpoint at 1024px (A11-427), which replaces the collapse at 820px", () => {

  it("is 248px wide at 1025px, with the page beside it", async () => {
    const { page, context } = await open("/tickets", { stand: STAND }, 1025);
    const { aside, main } = await boxes(page);
    expect(aside?.width).toBe(248);
    expect(main?.y).toBe(aside?.y);
    await context.close();
  });

  it("is the 57px top bar the full width at 1024px, with the page beneath it", async () => {
    const { page, context } = await open("/tickets", { stand: STAND }, 1024);
    const { aside, main } = await boxes(page);
    expect([aside?.width, aside?.height]).toEqual([1024, 57]);
    expect(main?.y ?? 0).toBeGreaterThanOrEqual((aside?.y ?? 0) + (aside?.height ?? 0));
    await context.close();
  });
});

describe("no horizontal overflow, and the screenshots", () => {
  it.each(ROUTES)("$path fits at 1440px and at 390px", async ({ path }) => {
    const written = await captureScreens(shared.browser, { origin: shared.site.origin, route: path, prepare: async (context) => { await serveInstance(context, { stand: boardSizedStand() }); } });
    expect(written.map((file) => pngSize(readFileSync(file))?.width)).toEqual(SCREENS.map(({ width }) => width));
    expect(written.every((file) => file.startsWith(SCREENSHOT_DIR))).toBe(true);
  });

  it("fits with a long project name and a long goal at 390px, in the chips and the scope sheet", async () => {
    const long = "a-project-with-a-very-long-name-that-has-no-break-in-it-at-all-and-keeps-going";
    const stand: Stand = { instances: { here: { config: config(), tickets: [ticket({ key: "A11-1", project: long, goals: [long]})] } } };
    const { fit } = await look(shared.browser, { route: "/tickets", url: `${shared.site.origin}/tickets` }, { screen: SCREENS[1], prepare: async (context) => { await serveInstance(context, { stand }); } });
    expect(fit.scrollWidth).toBeLessThanOrEqual(fit.clientWidth);
  });
});

async function tabbed(page: Page, count: number): Promise<string[]> {
  const names: string[] = [];
  for (let index = 0; index < count; index += 1) {
    await page.keyboard.press("Tab");
    names.push(await page.evaluate(() => {
      const element = document.activeElement as HTMLElement;
      return element.tagName === "SELECT" ? "select" : (element.getAttribute("aria-label") ?? element.textContent ?? "").trim().slice(0, 40);
    }));
  }
  return names;
}

describe("keyboard focus", () => {

  it("runs the bell, the switcher, Tickets, Runs, Outcomes, Lessons, the projects, the goals, then Settings, then the page, as the boards lay them out", async () => {
    const stand: Stand = { instances: { here: { ...STAND.instances?.here, queueFails: { status: 500, error: "boom" } } } };
    const { page, context } = await open("/runs", { stand });
    await page.getByRole("alert").waitFor();
    expect(await tabbed(page, 7)).toEqual(["Notifications, 0", "select", "Tickets3", "Runs", "Outcomes", "Lessons", "Settings"]);
    expect(await tabbed(page, 1)).toEqual(["Retry"]);
    await context.close();
  });

  it("puts the projects and goals between Lessons and Settings on Tickets", async () => {
    const { page, context } = await open("/tickets");
    await page.getByRole("button", { name: /^a11ign/ }).waitFor();
    expect(await tabbed(page, 13)).toEqual(["Notifications, 0", "select", "Tickets3", "Runs3", "Outcomes", "Lessons", "a11ign3", "agent-org1", "All goals3", "Clean boundaries1", "Fleet1", "(no Goal)1", "Settings"]);
    await context.close();
  });

  it("puts the Settings sub-nav between Lessons and Settings on Settings", async () => {
    const { page, context } = await open("/settings/workers");
    await page.getByRole("link", { name: /^Tickets\s*3$/ }).waitFor();
    expect(await tabbed(page, 11)).toEqual(["Notifications, 0", "select", "Tickets3", "Runs3", "Outcomes", "Lessons", "Models", "Workers", "Machine", "Plugins", "Settings"]);
    await context.close();
  });

  it("draws the focus ring: 2px solid, in the accent's lightest step, 1px off", async () => {
    const { page, context } = await open("/tickets");
    await page.getByRole("button", { name: /^a11ign/ }).waitFor();
    await page.keyboard.press("Tab");
    for (const target of ["select", "a", "button"]) {
      const ring = await page.evaluate((tag) => {
        const element = [...document.querySelectorAll<HTMLElement>(`aside ${tag}`)].find((candidate) => candidate.checkVisibility()) as HTMLElement;
        element.focus({ focusVisible: true } as FocusOptions);
        const { outlineStyle, outlineWidth, outlineColor, outlineOffset } = getComputedStyle(element);
        return { outlineStyle, outlineWidth, outlineColor, outlineOffset };
      }, target);
      expect(ring).toEqual({ outlineStyle: "solid", outlineWidth: "2px", outlineColor: "rgb(154, 161, 245)", outlineOffset: "1px" });
    }
    await context.close();
  });

  it("draws no ring on a press of the mouse", async () => {
    const { page, context } = await open("/tickets");
    const button = page.getByRole("button", { name: /^agent-org/ });
    await button.click();
    expect(await button.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe("none");
    await context.close();
  });
});

const animationOf = (page: Page) => page.locator(".sk").first().evaluate((element) => getComputedStyle(element).animationName);

describe("the skeleton and reduced motion", () => {

  it("shimmers while a read is out", async () => {
    const { page, context } = await open("/tickets", { hold: true });
    await page.getByRole("status", { name: "Loading tickets" }).waitFor();
    expect(await animationOf(page)).toBe("skeleton-shimmer");
    await context.close();
  });

  it("holds still when the browser asks for reduced motion", async () => {
    const { page, context } = await open("/tickets", { hold: true });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.getByRole("status", { name: "Loading tickets" }).waitFor();
    expect(await animationOf(page)).toBe("none");
    await context.close();
  });

  it("draws the sidebar's skeleton for the projects and goals while the tickets load", async () => {
    const { page, context } = await open("/tickets", { hold: true });
    const sidebarSkeleton = sidebarOf(page).getByRole("status", { name: "Loading projects and goals" });
    await sidebarSkeleton.waitFor();
    expect(await sidebarSkeleton.getAttribute("aria-busy")).toBe("true");
    await context.close();
  });
});
