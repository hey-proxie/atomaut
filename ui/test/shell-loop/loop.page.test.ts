import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Page } from "playwright-core";

import type { LoopReading } from "../../../src/ticket-mode/instance-health/loop-delay.types.ts";
import { ticketsBoardStand } from "../fixtures.ts";
import { serveInstance } from "../instance-routes.ts";
import { withWriter } from "../new-ticket/new-ticket-stand.ts";
import { overflowProblem, SCREENS } from "../screenshots.ts";
import { launchBrowser, startSite, UI_ROOT } from "../site.ts";
import type { SharedSite } from "../site.types.ts";
import type { HealthReads, Loop, OpenedLoop } from "./loop.page.types.ts";

const shared = {} as SharedSite;
beforeAll(async () => {
  shared.site = await startSite();
  shared.browser = await launchBrowser();
});
afterAll(async () => {
  await shared.browser?.close();
  await shared.site?.stop();
});

const CAPTURES = join(UI_ROOT, "captures", "shell-loop");
const reading = (p50Ms: number, p99Ms: number, maxMs: number): LoopReading => ({ p50Ms, p99Ms, maxMs, windowMs: 60_000, sinceStartMaxMs: maxMs, at: Date.UTC(2026, 9, 25, 17, 0) });
const PAGE = reading(0, 1, 3);

const LOOPS: readonly Loop[] = [
  { name: "normal", board: reading(2, 18, 41), text: "Loop p99 18 ms", warn: false, title: "Board p50 2 ms / p99 18 ms / max 41 ms, Page p50 0 ms / p99 1 ms / max 3 ms" },
  { name: "slow", board: reading(1004, 1213, 6680), text: "Loop p99 1.2 s: background work is holding the board", warn: true, title: "Board p50 1.0 s / p99 1.2 s / max 6.7 s, Page p50 0 ms / p99 1 ms / max 3 ms" },
];

/**
 * The Tickets board at `width`, its instance answering `board` on `/api/health` (or nothing, as one from before it), once its sidebar has the instance's counts.
 * The health route is registered after the stand-in because Playwright runs the last route that matches.
 * The sidebar's count is waited on, not the top bar's, because the top bar leaves it out at 1024px and below.
 */
async function openOn(board: LoopReading | null, width: number): Promise<OpenedLoop> {
  let healthReads = 0;
  const context = await shared.browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 } });
  await serveInstance(context, withWriter({ stand: ticketsBoardStand() }));
  await context.route("**/api/health", (route) => {
    healthReads += 1;
    const isAtRoot = new URL(route.request().url()).pathname === "/api/health";
    if (isAtRoot) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ loop: { page: PAGE } }) });
    if (board === null) return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "no route GET /api/health" }) });
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ loop: { board }, blocking: [] }) });
  });
  const page = await context.newPage();
  await page.goto(`${shared.site.origin}/tickets`);
  await page.locator(".nav-count").filter({ hasText: "37" }).waitFor({ state: "attached" });
  return { page, context, healthReads: () => healthReads };
}

const fits = (page: Page) => page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));

describe("the loop line under the connection pill, in Chromium", () => {
  it.each(LOOPS)("$name: the line says the p99, in the pill's own size, and fits at 1440px and at 390px", async (loop) => {
    mkdirSync(CAPTURES, { recursive: true });
    for (const screen of SCREENS) {
      const { page, context } = await openOn(loop.board, screen.width);
      try {
        await assertLoopLineThenCapture(page, loop, screen);
      } finally {
        await context.close();
      }
    }
  });

  it("an instance from before /api/health draws no line, and the pill stands as it did", async () => {
    const { page, context, healthReads } = await openOn(null, 1440);
    try {
      await assertDrawsNoLine(page, healthReads);
    } finally {
      await context.close();
    }
  });
});

/**
 * Checks the loop line's text, title, warning and size, then captures the page.
 * At 1024px and below the top bar leaves the line out, so the line is read, not drawn.
 * @param page the Tickets board, with its loop line
 * @param loop the loop case the line should show
 * @param loop.name the case's name, used in the capture
 * @param loop.text the text the line should say
 * @param loop.warn whether the line should carry the warning class
 * @param loop.title the title the line should carry
 * @param screen the viewport the page is sized to
 */
async function assertLoopLineThenCapture(page: Page, { name, text, warn, title }: Loop, screen: (typeof SCREENS)[number]): Promise<void> {
  const line = page.locator(".sidebar-head .loop-line");
  await line.waitFor({ state: screen.width > 1024 ? "visible" : "attached" });
  expect(await line.textContent()).toBe(text);
  expect(await line.getAttribute("title")).toBe(title);
  expect(await line.evaluate((element) => element.classList.contains("loop-line-warn"))).toBe(warn);
  const sizes = await page.evaluate(() => [".loop-line", ".pill"].map((selector) => {
    const element = document.querySelector(selector);
    if (element === null) throw new Error(`expected ${selector} on the page, and there is none`);
    return getComputedStyle(element).fontSize;
  }));
  expect(sizes[0]).toBe(sizes[1]);
  expect(overflowProblem({ route: `/tickets (loop ${name})`, width: screen.width, ...(await fits(page)) })).toBeNull();
  await page.evaluate(async () => { await document.fonts.ready; });
  writeFileSync(join(CAPTURES, `loop-${name}-${screen.width}x${screen.height}.png`), await page.screenshot({ fullPage: true }));
}

async function assertDrawsNoLine(page: Page, healthReads: HealthReads): Promise<void> {
  for (let waited = 0; healthReads() < 2 && waited < 5000; waited += 50) await page.waitForTimeout(50);
  expect(healthReads()).toBe(2);
  await page.waitForTimeout(200);
  expect(await page.locator(".loop-line").count()).toBe(0);
  expect(await page.locator(".pill").textContent()).toBe("Connected");
}
