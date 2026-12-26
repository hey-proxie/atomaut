import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BrowserContext, Page } from "playwright-core";
import { PERSONAL } from "../fixtures.ts";
import { serveInstance } from "../instance-routes.ts";
import type { Serving } from "../instance-routes.types.ts";
import { overflowProblem, SCREENS } from "../screenshots.ts";
import { launchBrowser, startSite, UI_ROOT } from "../site.ts";
import { addressOf, detailStand, queueOf, RUNS_OF, STATES, TERMINAL, type State } from "./run-detail-stand.ts";
import { NO_TERMINAL, RUN_ENDED, TAB_BLOCKED } from "../../src/run-detail/use-talk.ts";
import type { SharedSite } from "../site.types.ts";
import type { PageInContext } from "../index.types.ts";
import type { BoardReadyCheck, CaptureTarget, HerdrCase, TicketTitle } from "./run-detail.page.types.ts";

const shared = {} as SharedSite;
beforeAll(async () => {
  shared.site = await startSite();
  shared.browser = await launchBrowser();
});
afterAll(async () => {
  await shared.browser?.close();
  await shared.site?.stop();
});

/** Where the screenshots go: this page's own folder. */
const CAPTURES = join(UI_ROOT, "captures", "run-detail");

const widthOf = (page: Page) => page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));

/**
 * The breadcrumb of a run: the page's own, which is not drawn before the island has read the address and its run (until then the shell is the Runs page's list).
 * @param page the page to wait on
 */
const drawn = (page: Page) => page.getByRole("navigation", { name: "Breadcrumb" }).waitFor();

/** What each board draws first, which the capture waits for. */
const READY: Readonly<Record<State, BoardReadyCheck>> = {
  loading: (page) => page.getByRole("status", { name: "Loading run", exact: true }).waitFor(),
  missing: (page) => page.getByText("This run is no longer on the board").waitFor(),
  running: drawn,
  queued: drawn,
  blocked: drawn,
  needs: drawn,
  handback: drawn,
  awaiting: drawn,
  ready: drawn,
  done: drawn,
  failed: drawn,
  cancelled: drawn,
};

describe("Run detail in Chromium, over a stand-in instance", () => {
  it("opens a run at its address, with the title the board gives it", async () => {
    const { page, context } = await open({ stand: detailStand("running", { terminal: TERMINAL }) }, addressOf("running"));
    await READY.running(page);
    expect(await page.title()).toBe("Atomaut: Run detail");
    expect(await page.locator("h1").textContent()).toBe((RUNS_OF.running.runs[0].ticket as TicketTitle).title);
    expect(await page.locator(".step").count()).toBe(5);
    await context.close();
  });

  it("has the header's buttons in the board's colours", async () => {
    const { page, context } = await open({ stand: detailStand("failed") }, addressOf("failed"));
    await READY.failed(page);
    const colours = await page.locator(".run-buttons button").evaluateAll((buttons) => buttons.map((button) => [button.textContent, getComputedStyle(button).color, getComputedStyle(button).borderTopColor]));
    expect(colours).toEqual([["Retry", "rgb(231, 232, 236)", "rgb(58, 62, 71)"], ["Talk to it", "rgb(231, 232, 236)", "rgb(58, 62, 71)"], ["Dismiss", "rgb(180, 183, 192)", "rgb(46, 49, 56)"]]);
    await context.close();
    const running = await open({ stand: detailStand("running", { terminal: TERMINAL }) }, addressOf("running"));
    await READY.running(running.page);
    expect(await running.page.locator(".run-buttons button").evaluate((button) => [getComputedStyle(button).color, getComputedStyle(button).borderTopColor])).toEqual(["rgb(244, 163, 168)", "rgb(90, 43, 47)"]);
    await running.context.close();
  });
});

async function assertBoardFitsThenCapture(state: State, screen: (typeof SCREENS)[number]): Promise<void> {
  const { page, context } = await open({ stand: detailStand(state, { terminal: TERMINAL }) }, addressOf(state), screen.width);
  try {
    await showState(page, state, screen);
    await assertPageFitsThenSave(page, { route: `${addressOf(state)} (${state})`, name: state }, screen);
  } finally {
    await context.close();
  }
}

async function showState(page: Page, state: State, screen: (typeof SCREENS)[number]): Promise<void> {
  await page.setViewportSize(screen);
  await READY[state](page);
}

/**
 * Run detail in a new context at `width`, its instance calls answered by `serving`.
 * @param serving the stand that answers the instance's calls
 * @param address the run's address on the site
 * @param width the viewport's width in pixels
 */
async function open(serving: Serving, address: string, width = 1440): Promise<PageInContext> {
  const context = await shared.browser.newContext({ viewport: { width, height: 900 } });
  await serveInstance(context, serving);
  const page = await context.newPage();
  await page.goto(`${shared.site.origin}${address}`);
  return { page, context };
}

describe("no horizontal overflow, and the captures of the twelve boards", () => {
  it.each(STATES)("%s fits at 1440px and at 390px", async (state) => {
    for (const screen of SCREENS) await assertBoardFitsThenCapture(state, screen);
  });

  it("fits at 390px with a long unbroken title, callout, step, repository and worker", async () => {
    const long = "x".repeat(140);
    const running = { ...RUNS_OF.running.runs[0], ticket: { key: "A11-183", title: `${long} and a title that goes on`, url: "https://linear.app/a11ign/issue/A11-183" }, repos: [long], working: { reason: `background ${long}`, stalled: true },
      plannedSteps: [{ n: 1, title: long }, { n: 2, title: "two" }], worker: { instance: "agents", host: long } };
    const { page, context } = await open({ stand: { ...detailStand("running", { runs: [running] }), connections: [PERSONAL] } }, addressOf("running"), 390);
    await READY.running(page);
    expect(overflowProblem({ route: addressOf("running"), width: 390, ...(await widthOf(page)) })).toBeNull();
    await context.close();
  });

  it("fits at 390px with a long unbroken pull request name and a long refusal in the banner", async () => {
    const long = "y".repeat(140);
    const done = { ...RUNS_OF.done.runs[0], outcome: { kind: "ready-pr", prs: [{ repo: `a11ign/${long}`, url: `https://github.com/a11ign/${long}/pull/149` }] }, pullStates: {} };
    const stand = detailStand("done", { runs: [done], post: () => ({ status: 409, error: long }) });
    const { page, context } = await open({ stand }, addressOf("done"), 390);
    await READY.done(page);
    await page.getByRole("button", { name: "Dismiss" }).click();
    await page.getByRole("alert").waitFor();
    expect(overflowProblem({ route: addressOf("done"), width: 390, ...(await widthOf(page)) })).toBeNull();
    await context.close();
  });
});

const READY_RUN = RUNS_OF.ready.runs[0];
const HERDR_CASES: readonly HerdrCase[] = [
  { name: "no-terminal", stand: () => detailStand("ready", { post: () => queueOf([READY_RUN]) }), says: NO_TERMINAL },
  { name: "tab-blocked", stand: () => detailStand("ready", { terminal: TERMINAL, post: () => queueOf([READY_RUN]) }), says: TAB_BLOCKED, blocksTabs: true },
  { name: "refused", stand: () => detailStand("ready", { terminal: TERMINAL, post: () => ({ status: 409, error: "no session to resume: the worker's session was cleared when its run ended" }) }), says: "no session to resume" },
  { name: "run-ended", stand: () => detailStand("ready", { terminal: TERMINAL, post: () => queueOf([READY_RUN]) }), says: RUN_ENDED },
];

async function assertHerdrFitsThenCapture(herdr: HerdrCase, screen: (typeof SCREENS)[number]): Promise<void> {
  await using context = await shared.browser.newContext({ viewport: screen, deviceScaleFactor: 1 });
  const page = await pressTalkToIt(context, herdr);
  await assertPageFitsThenSave(page, { route: `${addressOf("ready")} (herdr ${herdr.name})`, name: `herdr-${herdr.name}` }, screen);
}

async function pressTalkToIt(context: BrowserContext, herdr: HerdrCase): Promise<Page> {
  if (herdr.blocksTabs === true) {
    // eslint-disable-next-line unicorn/no-global-object-property-assignment -- the init script runs in the page, where replacing window.open is how the browser refuses every new tab
    await context.addInitScript(() => { window.open = () => null; });
  }
  await serveInstance(context, { stand: herdr.stand() });
  const page = await context.newPage();
  await page.goto(`${shared.site.origin}${addressOf("ready")}`);
  await READY.ready(page);
  await page.locator(".run-buttons").getByRole("button", { name: "Talk to it" }).click();
  await page.getByRole("alert").filter({ hasText: herdr.says }).waitFor();
  return page;
}

describe("herdr does not open: each way Talk to it fails, in the page's failure banner, captured", () => {
  it.each(HERDR_CASES)("$name says why, at 1440px and at 390px", async (herdr) => {
    for (const screen of SCREENS) await assertHerdrFitsThenCapture(herdr, screen);
  });
});

/**
 * `page` fits `screen`'s width, failing as `route`, and is written under `name` as `run-detail-<name>-<W>x<H>.png` in this page's captures.
 * @param page the page to measure and capture
 * @param target the page's route and capture name
 * @param target.route the route the failure names
 * @param target.name the name the capture is written under
 * @param screen the screen whose width it must fit
 */
async function assertPageFitsThenSave(page: Page, { route, name }: CaptureTarget, screen: (typeof SCREENS)[number]): Promise<void> {
  await page.evaluate(async () => { await document.fonts.ready; });
  expect(overflowProblem({ route, width: screen.width, ...(await widthOf(page)) })).toBeNull();
  mkdirSync(CAPTURES, { recursive: true });
  writeFileSync(join(CAPTURES, `run-detail-${name}-${screen.width}x${screen.height}.png`), await page.screenshot({ fullPage: true }));
}
