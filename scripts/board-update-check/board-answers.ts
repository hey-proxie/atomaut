/**
 * What the throwaway board and its worker answer: the queue, the version running, and the pages' reports of an update.
 */

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { PageReport } from "../../src/ticket-mode/page-reports/page-reports.types.ts";
import { pageReportsPath, readPageReports } from "../../src/ticket-mode/page-reports/page-reports-file.ts";
import type { Layout } from "../board-update-check-run.ts";
import { portsOf, servicesEnvironment } from "../board-update-check-run.ts";
import type { PageReportsAnswer,QueueAnswer } from "./board-answers.types.ts";
import { BOARD_KEY } from "./first-install.ts";
import { RELOAD_MS, SECOND_MS,sleep } from "./waits.ts";

export const queueOf = async (layout: Layout): Promise<QueueAnswer> => {
  const { port } = portsOf(layout);
  const answer = await fetch(`http://127.0.0.1:${port}/api/queue`, { headers: { "x-ticket-token": BOARD_KEY } });
  return answer.json() as Promise<QueueAnswer>;
};

export const isPaneAlive = (layout: Layout): boolean => {
  try {
    process.kill(Number(readFileSync(layout.panePid, "utf8")), 0);
    return true;
  } catch {
    return false;
  }
};

/**
 * HEY-22: what the page left open told the throwaway board of `layout`. The newest report it holds once it holds `count` updates, waited for until the page would reload itself (it is sent when Back shows, and a few
 * seconds later the page is gone). Fails when none comes.
 */
export async function reportedBy(layout: Layout, count: number): Promise<PageReport> {
  const path = pageReportsPath(layout.state);
  const until = Date.now() + RELOAD_MS;
  while (Date.now() < until && readPageReports(path).updates.length < count) await sleep(250);
  const report = readPageReports(path).updates.at(-1)?.pages.at(-1);
  if (report === undefined) throw new Error(`the page reported no update to the board within ${RELOAD_MS / SECOND_MS} s of showing Back`);
  return report;
}

/** Whether the times of `report` that are set run in order. */
export const isInOrder = (report: PageReport): boolean => [report.updatingAt, report.slowAt, report.backAt].filter((at): at is number => at !== null).every((at, index, times) => index === 0 || at >= times[index - 1]);

/** What `ticket:page-reports --json` of the version folder `version` says, for the throwaway host of `layout`, which holds no board key in its environment. */
export function pageReportsOf(layout: Layout, version: string): PageReportsAnswer {
  const bin = join(layout.tool, "versions", version, "src", "bin.ts");
  const ran = spawnSync(process.execPath, [bin, "ticket:page-reports", "--json"], { env: { ...servicesEnvironment(layout), ATOMAUT_TICKET_HOST: layout.hostPath }, encoding: "utf8" });
  return JSON.parse(ran.stdout) as PageReportsAnswer;
}

/**
 * The services answer, on the version `expected` when given.
 * @param layout the run's layout
 * @param expected the version the services must answer on, when given
 */
export async function waitForInstance(layout: Layout, expected?: string): Promise<void> {
  const until = Date.now() + 90 * SECOND_MS;
  while (Date.now() < until) {
    if (await isAnsweringOn(layout, expected)) return;
    await sleep(500);
  }
  throw new Error(`the instance did not answer${expected === undefined ? "" : ` on ${expected}`}`);
}

async function isAnsweringOn(layout: Layout, expected: string | undefined): Promise<boolean> {
  const read = await queueAnswerOrNull(layout);
  return read !== null && (expected === undefined || read.update.version === expected);
}

async function queueAnswerOrNull(layout: Layout): Promise<QueueAnswer | null> {
  try {
    return await queueOf(layout);
  } catch {
    return null;
  }
}
