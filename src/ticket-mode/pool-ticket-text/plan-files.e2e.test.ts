/**
 * HEY-631: the board's thread does not wait for a read of a plan file. The file is a FIFO, so the read really waits in the system until another thread opens it to write, whichever function reads.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { Worker } from "node:worker_threads";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { AFTER_MERGE_CHECKS_HEADING } from "../after-merge/plan-section/format.ts";
import { seedListedChecks } from "../after-merge/sweep.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { didStartStandoffRound } from "../pool/standoff/pool-standoff/standoff-routing.ts";
import { briefOf } from "../pool-reviewers/review-brief.ts";
import { recordPlan } from "../pool-start/ticket-run-starts/plan-record.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { ReviewState } from "../reviewer-port/reviewer-port.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import type { Act, Board, BriefedPlan, SeededChecks, SlowRead, Try } from "./plan-files.e2e.types.ts";
import { readCurrentPlanText } from "./plan-files.ts";
import { inPlanFolder } from "./plan-folder.ts";

const DELAY_MS = 3000;
const LIMIT_MS = 100;
const TRIES = 3;

/** Writes the text into the FIFO after the delay, once for each time it is opened to read; it never blocks on an open, so it can be ended. */
const WRITER = `const { workerData } = require("node:worker_threads");
const fs = require("node:fs");
setTimeout(() => setInterval(() => {
  let handle;
  try { handle = fs.openSync(workerData.path, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK); } catch { return; }
  fs.writeSync(handle, workerData.text);
  fs.closeSync(handle);
}, 50), workerData.delay);`;

const URL = "https://github.com/o/r/pull/7";
const LINE = "The release note is posted.";
const PLAN_TEXT = `# Plan

## Decisions made without a person

- Product: the pill says Held.

### Step 1 of 2: Read

### Step 2 of 2: Write

${AFTER_MERGE_CHECKS_HEADING}

- \`${LINE}\`
  - Runner: person
  - Escalation: outward
  - Evidence: the post's address
`;

/** On a board holding `entry` whose plan takes {@link DELAY_MS} to read, call `act`, judge what it did with `check`, and answer the longest gap. */
async function slowTry({ entry, act, check }: SlowRead): Promise<number> {
  const made = board(entry);
  execFileSync("mkfifo", [made.plan]);
  const writer = new Worker(WRITER, { eval: true, workerData: { path: made.plan, text: PLAN_TEXT, delay: DELAY_MS } });
  const began = performance.now();
  let result: unknown;
  const longest = await longestGap(async () => { result = await act(made); });
  await writer.terminate();
  assert.ok(performance.now() - began >= DELAY_MS - 100, "the call waited for the read");
  check(result, made);
  return longest;
}

/** A board holding `entry` as its one run, with that run's plan folder. */
function board(entry: Readonly<Record<string, unknown>> = {}): Board {
  const stateDirectory = temporaryDirectory("plan-files-");
  let queue = { entries: [{ ticket: { key: "A-1", description: "" }, ...entry }], runLog: {} } as unknown as Queue;
  const store = { get: () => queue, set: (next: Queue) => { queue = next; } };
  const context = { settings: { stateDir: stateDirectory, plan: "plan" }, store, now: () => 1000 } as unknown as PoolContext;
  const paths = join(ticketDirectory({ stateDir: stateDirectory } as never, "A-1"), "paths");
  mkdirSync(paths, { recursive: true });
  const held = (): Entry => queue.entries[0];
  const change = (next: Readonly<Record<string, unknown>>) => store.set({ ...queue, entries: [{ ...held(), ...next } as Entry] });
  return { context, paths, held, change, plan: join(paths, "A-1-0001-plan-x.md") };
}

/** The longest gap a 20 ms timer of this thread had while `act` ran. */
async function longestGap(act: Act): Promise<number> {
  let last = performance.now();
  let longest = 0;
  const tick = (): void => {
    longest = Math.max(longest, performance.now() - last);
    last = performance.now();
  };
  const timer = setInterval(tick, 20);
  await act();
  clearInterval(timer);
  tick();
  return longest;
}

/**
 * The best of at most {@link TRIES} tries of `attemptOnce` is under the limit, so a loaded machine does not fail it; a synchronous read holds the thread for {@link DELAY_MS} every time. An ordinary plan is read first, so what is loaded
 * once is not counted.
 * @param attemptOnce one try
 */
async function assertThreadAnswers(attemptOnce: Try): Promise<void> {
  const warm = board();
  writeFileSync(warm.plan, PLAN_TEXT);
  await recordPlan(warm.context, ["A-1"]);
  let best = Infinity;
  for (let tried = 0; tried < TRIES && best >= LIMIT_MS; tried += 1) best = Math.min(best, await attemptOnce());
  assert.ok(best < LIMIT_MS, `the timer had a gap of ${Math.round(best)} ms`);
}

const reviewState = { view: { body: "" } } as unknown as ReviewState;

test("HEY-631: a plan that takes 3 s to read does not hold the thread while a reviewer is briefed", { timeout: 60_000 }, async () => {
  await assertThreadAnswers(() => slowTry({
    entry: { review: [{ repo: "r", url: URL }] },
    act: ({ context }) => briefOf(context, URL, reviewState),
    check: (brief) => assert.match((brief as BriefedPlan).planDecisions ?? "", /the pill says Held/),
  }));
});

test("HEY-631: nor while a run starts and its plan's steps are recorded", { timeout: 60_000 }, async () => {
  await assertThreadAnswers(() => slowTry({
    entry: {},
    act: async ({ context }) => { await recordPlan(context, ["A-1"]); },
    check: (_result, { held }) => assert.deepEqual(held().plannedSteps?.map(({ n }) => n), [1, 2]),
  }));
});

test("HEY-631: nor while the After-merge checks are seeded from the plan", { timeout: 60_000 }, async () => {
  await assertThreadAnswers(() => slowTry({
    entry: { phase: "finished", finishedAt: 500, afterMerge: [{ line: LINE, owner: null }] },
    act: async ({ context }) => seedListedChecks(context),
    check: (file) => assert.equal((file as SeededChecks).checks["A-1#1"].runner, "person"),
  }));
});

/** A finished run with an open stand-off at head h1, which is routed to its worker. */
const STANDOFF = { url: URL, head: "h1", stage: "open", review: null, decisions: null, reply: null, reasons: "Still over the limit." };
const stoodOff = { phase: "finished", finishedAt: 500, standoff: STANDOFF, pullHeads: { [URL]: { head: "h1" } } };

test("HEY-631: a stand-off whose run has not changed during the plan's read is routed", async () => {
  const made = board(stoodOff);
  writeFileSync(made.plan, PLAN_TEXT);
  assert.equal(await didStartStandoffRound(made.context, made.held()), true);
  assert.equal(made.held().phase, "queued");
});

const OTHER = "https://github.com/o/r/pull/8";
const CHANGES = {
  "is queued again": { phase: "queued" },
  "holds a stand-off of another pull request": { standoff: { ...STANDOFF, url: OTHER }, pullHeads: { [OTHER]: { head: "h1" } } },
  "holds a stand-off at another head": { standoff: { ...STANDOFF, head: "h2" }, pullHeads: { [URL]: { head: "h2" } } },
  "holds a stand-off at another stage": { standoff: { ...STANDOFF, stage: "planned" } },
  "has moved its pull request's head": { pullHeads: { [URL]: { head: "h2" } } },
  "holds no stand-off": { standoff: undefined },
};

for (const [what, next] of Object.entries(CHANGES)) {
  test(`HEY-631: a stand-off whose run ${what} during the plan's read is not routed`, async () => {
    const made = board(stoodOff);
    writeFileSync(made.plan, PLAN_TEXT);
    const routing = didStartStandoffRound(made.context, made.held());
    made.change(next);
    const changed = made.held();
    assert.equal(await routing, false);
    assert.equal(made.held(), changed, "the queue was not written");
  });
}

test("HEY-631: the current plan is read only once the turn before it in the folder ends, so a file moved in that turn is not asked for", async () => {
  const made = board();
  writeFileSync(made.plan, "old");
  const gate = Promise.withResolvers<undefined>();
  const moved = inPlanFolder(dirname(made.paths), async () => {
    await gate.promise;
    renameSync(made.plan, join(made.paths, "A-1-0002-plan-y.md"));
  });
  const reading = readCurrentPlanText(made.context, "A-1");
  await new Promise((resolve) => setTimeout(resolve, 50));
  gate.resolve(undefined);
  await moved;
  assert.equal(await reading, "old");
});

test("HEY-631: a plan folder that cannot be listed rejects with its name, and one that is not there is no plan", async () => {
  const made = board();
  assert.equal(await readCurrentPlanText(made.context, "A-2"), null);
  writeFileSync(join(made.paths, "..", "..", "A-3"), "a file where a ticket's folder goes");
  await assert.rejects(readCurrentPlanText(made.context, "A-3"), /its plan folder could not be read/);
});
