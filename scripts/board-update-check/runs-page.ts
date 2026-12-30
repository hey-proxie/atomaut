/**
 * The Runs page in a paired headless Chromium.
 */

import { dirname } from "node:path";

import type { Browser,Page } from "playwright-core";

import { HOST_FILE_ENV } from "../../src/ticket-mode/jobserver/ticket-state-directory.ts";
import { pairingCode } from "../../src/ticket-mode/remote-access/pair-command.ts";
import { readTicketSettings } from "../../src/ticket-mode/settings/host-file-reading.ts";
import type { Layout } from "../board-update-check-run.ts";
import { RELOAD_MS,WAIT_MS } from "./waits.ts";

export const textOf = async (page: Page, selector: string): Promise<string> => (await page.locator(selector).first().textContent({ timeout: WAIT_MS })) ?? "";

/**
 * The page reloaded itself onto the new version, and shows the Runs page again.
 * @param page the page left open
 */
export async function reloaded(page: Page): Promise<void> {
  await page.waitForEvent("load", { timeout: RELOAD_MS });
  await page.locator("#run-T-1").waitFor({ timeout: WAIT_MS });
}

/**
 * A paired Chromium on the Runs page of the throwaway board, once it shows the run.
 * @param browser the headless Chromium
 * @param layout the run's layout
 * @param uiPort the port of the board's page
 */
export async function openRuns(browser: Browser, layout: Layout, uiPort: number): Promise<Page> {
  const { code } = await pairingCode(readTicketSettings({ [HOST_FILE_ENV]: layout.hostPath }, undefined, dirname(layout.hostPath)));
  const paired = await fetch(`http://127.0.0.1:${uiPort}/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
  const session = /^(ticket_session)=([^;]+)/.exec(paired.headers.getSetCookie()[0] ?? "");
  if (session === null || !paired.ok) throw new Error(`the throwaway board did not pair (${paired.status})`);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addCookies([{ name: session[1], value: session[2], url: `http://127.0.0.1:${uiPort}` }]);
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${uiPort}/runs`);
  await page.locator("#run-T-1").waitFor({ timeout: WAIT_MS });
  return page;
}
