/**
 * The check of a normal update with a run live.
 */

import type { Page } from "playwright-core";

import type { PageReport } from "../../src/ticket-mode/page-reports/page-reports.types.ts";
import type { Layout } from "../board-update-check-run.ts";
import { updateInChild } from "./apply-update.ts";
import { isInOrder, isPaneAlive, pageReportsOf, queueOf,reportedBy } from "./board-answers.ts";
import { expectThat } from "./expectations.ts";
import type { Release } from "./remote.types.ts";
import { reloaded,textOf } from "./runs-page.ts";
import { BUILD_MS,SLOW_DOWN_MS } from "./waits.ts";

/**
 * (1) A normal update with the run live: Updating, Slow, Back, a reload; the run and its worker carry on.
 * @param layout the run's layout
 * @param page the Runs page left open
 * @param release publishes a release of the given version
 */
export async function normalUpdate(layout: Layout, page: Page, release: Release): Promise<void> {
  release("0.280.0");
  const normal = updateInChild(layout, SLOW_DOWN_MS);
  await normalUpdateShown(layout, page);
  const report = await normalUpdateBackAndReported(layout, page);
  await normalUpdateSettled(layout, normal, report);
}

async function normalUpdateShown(layout: Layout, page: Page): Promise<void> {
  await page.locator(".updating-card").waitFor({ timeout: BUILD_MS + SLOW_DOWN_MS });
  expectThat("a normal update: the page left open shows Updating Atomaut, from v0.273 to v0.280", [await textOf(page, ".updating-title"), await textOf(page, ".updating-sub")], ([title, sub]) => title === "Updating Atomaut" && sub === "Moving this instance from v0.273 to v0.280. This page reconnects by itself.");
  expectThat("and the pill is amber Updating, the sidebar kept, and the runs sentence is the normal one", [await textOf(page, ".pill"), await page.locator(".sidebar").count(), await textOf(page, ".updating-runs")], ([pill, sidebar, runs]) => pill === "Updating" && sidebar === 1 && runs === "Runs already working keep going. Each stays on the version it started on, and new runs start on v0.280.");
  expectThat("the worker's process is alive while the board is down", isPaneAlive(layout), Boolean);
}

async function normalUpdateBackAndReported(layout: Layout, page: Page): Promise<PageReport> {
  await page.getByRole("heading", { name: "Still updating" }).waitFor({ timeout: SLOW_DOWN_MS });
  expectThat("after a minute of failed polls it is Still updating, with the atomaut doctor note", await textOf(page, ".updating-slow"), (note) => note.includes("atomaut doctor"));
  await page.getByRole("heading", { name: "Updated to v0.280" }).waitFor({ timeout: SLOW_DOWN_MS });
  expectThat("when the board answers on v0.280 the page shows Updated to v0.280 with Back to Tickets, and the pill is Connected", [await page.getByRole("link", { name: "Back to Tickets" }).getAttribute("href"), await textOf(page, ".pill")], ([href, pill]) => href === "/tickets" && pill === "Connected");
  const report = await reportedBy(layout, 1);
  expectThat("HEY-22: the page left open told the board what it showed: Runs, v0.273.0 to v0.280.0, Updating, Slow and Back, in order", report, (held) => held.page === "Runs" && held.from === "v0.273.0" && held.to === "v0.280.0" && held.views.join(',') === "updating,slow,back" && isInOrder(held));
  await reloaded(page);
  expectThat("five seconds later the page reloads onto the new version, and shows the Runs page again", await page.locator(".updating-card").count(), (cards) => cards === 0);
  return report;
}

async function normalUpdateSettled(layout: Layout, normal: Promise<number>, report: PageReport): Promise<void> {
  expectThat("the update finished (exit 0)", await normal, (status) => status === 0);
  expectThat("HEY-22: `ticket:page-reports --json`, run from the new version's folder with no board key, names that update as the last, with the page's times", pageReportsOf(layout, "v0.280.0"), (answer) => answer.running === "v0.280.0" && answer.last?.pages.length === 1 && answer.last.pages[0].backAt === report.backAt && answer.last.pages[0].updatingAt === report.updatingAt);
  const after = await queueOf(layout);
  const run = after.entries.find((entry) => entry.ticket.key === "T-1");
  expectThat("the run kept going through the normal update: still running, on v0.273, while the instance runs v0.280", [run?.phase, run?.toolVersion, after.update.version], ([phase, tool, version]) => phase === "running" && tool === "v0.273.0" && version === "v0.280.0");
  expectThat("and the worker's process is the same live process", isPaneAlive(layout), Boolean);
}
