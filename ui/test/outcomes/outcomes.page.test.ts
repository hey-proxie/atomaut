import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { BrowserContext } from "playwright-core";

import { outcomesAnswer } from "../../../src/ticket-mode/outcomes/route.ts";
import { captureName } from "../../../src/ticket-mode/ui-server/capture.ts";
import { boardSizedStand } from "../fixtures.ts";
import { serveInstance } from "../instance-routes.ts";
import { overflowProblem, SCREENS } from "../screenshots.ts";
import { launchBrowser, startSite, UI_ROOT } from "../site.ts";
import type { SharedSite } from "../site.types.ts";
import { DAY, NOW, outcomesFiles } from "./outcomes-stand.ts";
import type { OutcomesFiles } from "./outcomes-stand.types.ts";

const shared = {} as SharedSite;
beforeAll(async () => {
  shared.site = await startSite();
  shared.browser = await launchBrowser();
});
afterAll(async () => {
  await shared.browser?.close();
  await shared.site?.stop();
});

const CAPTURES = join(UI_ROOT, "captures", "outcomes");
const WEEK = `/outcomes?from=${NOW - 7 * DAY}&to=${NOW}`;

async function assertDrawsFigureRunsThenCapture(context: BrowserContext, screen: (typeof SCREENS)[number]): Promise<void> {
  await serveOutcomes(context, outcomesFiles());
  const page = await context.newPage();
  await page.goto(`${shared.site.origin}${WEEK}`);
  await page.getByRole("heading", { name: "By model and effort" }).waitFor();
  expect(await page.locator(".page-count").first().textContent()).toBe("3 runs");
  await page.getByRole("button", { name: /^opus\/high, Cost:/ }).click();
  await page.getByRole("heading", { name: "Cost, opus/high" }).waitFor();
  expect(await page.locator(".outcomes-run").allTextContents()).toEqual(["A11-1", "A11-2"]);
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
  expect(overflowProblem({ route: WEEK, width: screen.width, scrollWidth, clientWidth })).toBeNull();
  mkdirSync(CAPTURES, { recursive: true });
  writeFileSync(join(CAPTURES, captureName("outcomes", screen)), await page.screenshot({ fullPage: true }));
}

/**
 * Answers `/api/outcomes` with the real route over `files`; every other instance call as the board-sized stand-in does. Routes added later are matched first.
 * @param context the browser context the routes are added to
 * @param files the scratch log the route reads, by its state directory and host path
 */
async function serveOutcomes(context: BrowserContext, files: OutcomesFiles): Promise<void> {
  await serveInstance(context, { stand: boardSizedStand() });
  await context.route(/\/api\/outcomes(\?|$)/, (route) => {
    const [status, body] = outcomesAnswer({ stateDir: files.stateDir, hostPath: files.hostPath, now: NOW }, new URL(route.request().url()).searchParams);
    return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  });
}

describe("the Outcomes page at 1440px and at 390px", () => {
  it.each(SCREENS)("draws the week's tables and the runs behind a figure, with no horizontal overflow, at $width px", async (screen) => {
    await using context = await shared.browser.newContext({ viewport: screen, deviceScaleFactor: 1 });
    await assertDrawsFigureRunsThenCapture(context, screen);
  });
});
