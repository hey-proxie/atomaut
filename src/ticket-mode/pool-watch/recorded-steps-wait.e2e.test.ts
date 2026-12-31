/** HEY-631: the first pass after a start reads the plans of the runs with recorded steps without holding the board's thread. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Worker } from "node:worker_threads";

import type { PlannedStep } from "../plan-claims/plan-step-sections.types.ts";
import { followed } from "../pool/fixtures/plan-and-ci-fixture/followed-tracker.test.support.ts";
import { settled, setup } from "../pool/fixtures/run-setup-fixture.test.support.ts";
import { ticketDirectory } from "../pool/pool.ts";
import { assertThreadAnswers, DELAY_MS, longestGap, slowPlanFile } from "../pool-ticket-text/plan-read-delay.test.support.ts";

const PLAN_TEXT = "# Plan\n\n## Step 1: Read\n\nText.\n\n## Step 2: Write\n\nText.\n";
const STALE = [{ n: 1, title: "The old step" }];

/** Tells the test when the FIFO is being read, and writes the text only a while later, once for each time it is opened to read. */
const ANNOUNCING_WRITER = `const { workerData, parentPort } = require("node:worker_threads");
const fs = require("node:fs");
const serve = () => {
  let handle;
  try { handle = fs.openSync(workerData.path, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK); } catch { return setTimeout(serve, 20); }
  parentPort.postMessage("reading");
  setTimeout(() => { fs.writeSync(handle, workerData.text); fs.closeSync(handle); setTimeout(serve, 20); }, 500);
};
serve();`;

/** The first pass on an ordinary plan, before the timed one. */
async function passOnOrdinaryPlan(): Promise<void> {
  const made = await restartedBoard();
  writeFileSync(made.plan, PLAN_TEXT);
  await made.pool.tick();
}

/** NBF-1 running with stale recorded steps, the board restarted since, and `plan` the path its plan file goes to. */
async function restartedBoard() {
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: { plan: "plan" }, source: followed(["NBF-1"]).tracker });
  await made.pool.tick();
  await made.pool.tick();
  await settled();
  assert.equal(made.entry("NBF-1").phase, "running");
  const record = (plannedSteps: PlannedStep[]): void => {
    const queue = made.store.get();
    made.store.set({ ...queue, entries: queue.entries.map((entry) => ({ ...entry, plannedSteps })) });
  };
  record(STALE);
  const paths = join(ticketDirectory(made.settings, "NBF-1"), "paths");
  mkdirSync(paths, { recursive: true });
  const titles = (): string[] | undefined => made.entry("NBF-1").plannedSteps?.map(({ title }) => title);
  return { pool: made.restart(), record, titles, plan: join(paths, "NBF-1-0001-plan-x.md") };
}

/** The first pass of a restarted board whose plan takes long to read; answers the longest gap of the timer. */
async function slowFirstPass(): Promise<number> {
  const made = await restartedBoard();
  const writer = slowPlanFile(made.plan, PLAN_TEXT);
  const began = performance.now();
  const longest = await longestGap(async () => { await made.pool.tick(); });
  await writer.terminate();
  assert.ok(performance.now() - began >= DELAY_MS - 100, "the pass waited for the read");
  assert.deepEqual(made.titles(), ["Read", "Write"]);
  return longest;
}

test("HEY-631: a plan that takes 3 s to read does not hold the thread during the first pass after a start, which refreshes its run's steps", { timeout: 60_000 }, async () => {
  await assertThreadAnswers(passOnOrdinaryPlan, slowFirstPass);
});

test("HEY-631: a run whose recorded steps change during the read keeps the newer ones", { timeout: 60_000 }, async () => {
  const made = await restartedBoard();
  execFileSync("mkfifo", [made.plan]);
  const writer = new Worker(ANNOUNCING_WRITER, { eval: true, workerData: { path: made.plan, text: PLAN_TEXT } });
  writer.once("message", () => made.record([{ n: 1, title: "Written since" }]));
  await made.pool.tick();
  await writer.terminate();
  assert.deepEqual(made.titles(), ["Written since"]);
});

test("HEY-631: a run whose plan cannot be read does not stop the next run's steps from being refreshed", async () => {
  const keys = ["NBF-1", "NBF-2"];
  const made = setup({ max: 2, keys, tickets: { plan: "plan" }, source: followed(keys).tracker });
  await made.pool.tick();
  await made.pool.tick();
  await settled();
  const queue = made.store.get();
  made.store.set({ ...queue, entries: queue.entries.map((entry) => ({ ...entry, plannedSteps: STALE })) });
  const [unreadable, readable] = keys.map((key) => join(ticketDirectory(made.settings, key), "paths"));
  mkdirSync(join(unreadable, "NBF-1-0001-plan-x.md"), { recursive: true });
  mkdirSync(readable, { recursive: true });
  writeFileSync(join(readable, "NBF-2-0001-plan-x.md"), PLAN_TEXT);
  await made.restart().tick();
  assert.deepEqual(keys.map((key) => made.entry(key).plannedSteps?.map(({ title }) => title)), [["The old step"], ["Read", "Write"]]);
});
