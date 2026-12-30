import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Page } from "playwright-core";

import { present } from "../../src/lib/present.ts";
import { captureName } from "../../src/ticket-mode/ui-server/capture.ts";
import { PERSONAL, ticketsBoardStand } from "./fixtures.ts";
import type { InstanceAnswers, Stand } from "./fixtures.types.ts";
import { HERE } from "./fixtures/stand-defaults.ts";
import type { PageInContext } from "./index.types.ts";
import { serveInstance } from "./instance-routes.ts";
import { withWriter } from "./new-ticket/new-ticket-stand.ts";
import { overflowProblem, SCREENS, SCREENSHOT_DIR } from "./screenshots.ts";
import { launchBrowser, startSite } from "./site.ts";
import type { SharedSite } from "./site.types.ts";
import type { DroppingStand } from "./tickets-unreachable.page.types.ts";

const shared = {} as SharedSite;
beforeAll(async () => {
  shared.site = await startSite();
  shared.browser = await launchBrowser();
});
afterAll(async () => {
  await shared.browser?.close();
  await shared.site?.stop();
});

const ROUTE = "/tickets";
const REFUSAL = "cannot reach personal over SSH: agents: Permission denied (publickey).";

/** The Tickets board's instance as an SSH connection that can be taken down, beside this machine's. */
function droppingStand(): DroppingStand {
  const base = ticketsBoardStand();
  const board = present(base.instances, "the instances of the board").personal;
  const link = { down: false };
  const personal: InstanceAnswers = { ...board, get queueFails() { return link.down ? { status: 502, error: REFUSAL } : undefined; } };
  return { stand: { connections: [HERE, PERSONAL], instances: { personal, here: board } }, link };
}

/**
 * The page on the SSH connection at `width`, with Backlog open as the board draws it, and the stand-in answering.
 * @param stand the stand the instance answers from
 * @param width the viewport's width in pixels
 */
async function opened(stand: Stand, width: number): Promise<PageInContext> {
  const context = await shared.browser.newContext({ viewport: { width, height: 900 } });
  await context.addInitScript(() => localStorage.setItem("ticket-mode.open", '["Backlog"]'));
  await serveInstance(context, withWriter({ stand }));
  const page = await context.newPage();
  await page.goto(`${shared.site.origin}${ROUTE}?connection=personal`);
  await page.locator(".row").first().waitFor();
  return { page, context };
}

const opacityOfFirstRow = (page: Page) => page.locator(".row").first().evaluate((row) => getComputedStyle(row).opacity);
const countOfLastKnown = (page: Page) => page.getByText("Last known", { exact: true }).count();

/**
 * The window gains focus, which makes the polls read at once.
 * @param page the page whose window gains focus
 */
const refocus = (page: Page) => page.evaluate(() => globalThis.dispatchEvent(new Event("focus")));

async function capture(page: Page, name: string, screen: (typeof SCREENS)[number]): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
  expect(overflowProblem({ route: `${ROUTE}-${name}`, width: screen.width, scrollWidth, clientWidth })).toBeNull();
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  writeFileSync(join(SCREENSHOT_DIR, captureName(`${ROUTE}-${name}`, screen)), await page.screenshot({ fullPage: true }));
}

describe("the Instance unreachable board, built", () => {
  it.each(SCREENS)("draws the alert over the last tickets, then the reconnected banner after Check now, with no overflow at $width px", async (screen) => {
    const { stand, link } = droppingStand();
    const { page, context } = await opened(stand, screen.width);
    link.down = true;
    await refocus(page);
    const alert = page.getByRole("alert");
    await alert.waitFor();
    expect(await alert.textContent()).toContain(REFUSAL);
    expect(await alert.textContent()).toContain("The tickets below are the last ones it saw, and queueing is paused until it reconnects.");
    expect(await countOfLastKnown(page)).toBe(1);
    expect(await page.getByRole("button", { name: "Check now" }).isVisible()).toBe(true);
    expect(await page.getByRole("button", { name: "Switch to this machine" }).isVisible()).toBe(true);
    expect(await page.locator(".row").count()).toBe(25);
    expect(await page.locator(".row input[type=checkbox]:not(:disabled)").count()).toBe(0);
    expect(await page.getByRole("button", { name: "New ticket" }).isDisabled()).toBe(true);
    expect(await opacityOfFirstRow(page)).toBe("0.6");
    await capture(page, "unreachable", screen);
    link.down = false;
    await page.getByRole("button", { name: "Check now" }).click();
    await page.getByText("personal is reached over SSH again. Showing live tickets.").waitFor();
    expect(await page.getByRole("alert").count()).toBe(0);
    expect(await countOfLastKnown(page)).toBe(0);
    expect(await opacityOfFirstRow(page)).toBe("1");
    await capture(page, "reconnected", screen);
    await context.close();
  });
});
