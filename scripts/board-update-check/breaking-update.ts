/**
 * The check of a breaking release, drained while a run is live.
 */

import type { ChildProcess } from "node:child_process";
import { join } from "node:path";

import type { Page } from "playwright-core";

import { drainPath,readDrain } from "../../src/install/update/update-drain.ts";
import type { Layout } from "../board-update-check-run.ts";
import { updateInChild } from "./apply-update.ts";
import { isInOrder,queueOf, reportedBy } from "./board-answers.ts";
import type { BreakingUpdateInput } from "./breaking-update.types.ts";
import { expectThat } from "./expectations.ts";
import { reloaded,textOf } from "./runs-page.ts";
import { BUILD_MS, DRAIN_WAIT_MS, QUICK_DOWN_MS, SECOND_MS, sleep, SLOW_DOWN_MS,WAIT_MS } from "./waits.ts";

/**
 * (2) A breaking release, drained while the run is live: the banner and the run's line; then the worker ends and the update applies: Updating, Back, a reload, no banner.
 * @param input what the update reads
 * @param input.layout the run's layout
 * @param input.page the Runs page left open
 * @param input.pane the worker's process
 * @param input.release cuts the breaking release
 */
export async function breakingUpdate(input: BreakingUpdateInput): Promise<void> {
  const { layout, page, pane, release } = input;
  release("0.281.0", "Breaking: ");
  await drainShownAndHeld(layout, page);
  await workerEndsDuringDrain(layout, pane);
  const applying = updateInChild(layout, QUICK_DOWN_MS);
  await updateAppliedAndBack(layout, page);
  await breakingUpdateApplied(layout, page, applying);
}

async function breakingUpdateApplied(layout: Layout, page: Page, applying: Promise<number>): Promise<void> {
  const drain = readDrain(drainPath({ ATOMAUT_HOME: layout.org } as NodeJS.ProcessEnv, join(layout.directory, "home"))).kind;
  expectThat("the page reloads, with no banner and no card; the drain record is gone", [await page.locator(".drain-banner").count(), await page.locator(".updating-card").count(), drain], ([banner, card, kind]) => banner === 0 && card === 0 && kind === "none");
  const status = await applying;
  const queued = await queueOf(layout);
  expectThat("the breaking update finished (exit 0), and the instance runs v0.281", [status, queued.update.version], ([code, version]) => code === 0 && version === "v0.281.0");
}

async function drainShownAndHeld(layout: Layout, page: Page): Promise<void> {
  expectThat("a breaking release with a run live is built and drained, not applied (exit 0)", await updateInChild(layout, QUICK_DOWN_MS), (status) => status === 0);
  await page.locator(".drain-banner").waitFor({ timeout: WAIT_MS });
  expectThat("the Runs page shows the amber banner, from the backend's words", await textOf(page, ".drain-banner"), (text) => /^Updating to v0\.281 \(breaking\): no new runs start; 1 run finishing; forced at \d\d:\d\d$/.test(text));
  expectThat("and the live run's note says finishing before the update", await textOf(page, "#run-T-1 .run-note"), (note) => note.includes("finishing before the update"));
  const queued = await queueOf(layout);
  expectThat("nothing was swapped: the instance still runs v0.280, and the page shows no card", [queued.update.version, await page.locator(".updating-card").count()], ([version, cards]) => version === "v0.280.0" && cards === 0);
}

async function workerEndsDuringDrain(layout: Layout, pane: ChildProcess): Promise<void> {
  pane.kill("SIGTERM");
  const until = Date.now() + DRAIN_WAIT_MS;
  while (Date.now() < until && (await hasRunningEntry(layout))) await sleep(2 * SECOND_MS);
  const queued = await queueOf(layout);
  expectThat("the worker ends, the board records the run as finished", queued.entries.every((entry) => entry.phase !== "running"), Boolean);
}

async function hasRunningEntry(layout: Layout): Promise<boolean> {
  const queued = await queueOf(layout);
  return queued.entries.some((entry) => entry.phase === "running");
}

async function updateAppliedAndBack(layout: Layout, page: Page): Promise<void> {
  await page.locator(".updating-card").waitFor({ timeout: BUILD_MS + QUICK_DOWN_MS });
  expectThat("applied, the page shows Updating with the breaking release's words", [await textOf(page, ".updating-sub"), await textOf(page, ".updating-runs")], ([sub, runs]) => sub.startsWith("Moving this instance from v0.280 to v0.281.") && runs.startsWith("This is a breaking release, so it waited for live runs to finish and started no new ones."));
  await page.getByRole("heading", { name: "Updated to v0.281" }).waitFor({ timeout: SLOW_DOWN_MS });
  expectThat("and Back, with the breaking release's Back words", await textOf(page, ".updating-runs"), (runs) => runs.startsWith("This was a breaking release, so no new runs started while it waited."));
  const reported = await reportedBy(layout, 2);
  expectThat("HEY-22: and the page told the board that update too: Runs, v0.280.0 to v0.281.0, Updating and Back", reported, (held) => held.page === "Runs" && held.from === "v0.280.0" && held.to === "v0.281.0" && held.views.join(',') === "updating,back" && isInOrder(held));
  await reloaded(page);
}
