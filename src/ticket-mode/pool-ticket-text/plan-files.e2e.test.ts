/** HEY-631: the board's thread does not wait for a read of a plan file. */
import assert from "node:assert/strict";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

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
import type { Board, BriefedPlan, SeededChecks, SlowRead } from "./plan-files.e2e.types.ts";
import { readCurrentPlanText } from "./plan-files.ts";
import { inPlanFolder } from "./plan-folder.ts";
import { assertThreadAnswers, DELAY_MS, longestGap, slowPlanFile } from "./plan-read-delay.test.support.ts";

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
  const writer = slowPlanFile(made.plan, PLAN_TEXT);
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
  const context = { settings: { stateDir: stateDirectory, plan: "plan", clones: {} }, store, now: () => 1000 } as unknown as PoolContext;
  const paths = join(ticketDirectory({ stateDir: stateDirectory } as never, "A-1"), "paths");
  mkdirSync(paths, { recursive: true });
  const held = (): Entry => queue.entries[0];
  const change = (next: Readonly<Record<string, unknown>>) => store.set({ ...queue, entries: [{ ...held(), ...next } as Entry] });
  return { context, paths, held, change, plan: join(paths, "A-1-0001-plan-x.md") };
}

/** A run's start on an ordinary plan, before the timed calls. */
async function startOnOrdinaryPlan(): Promise<void> {
  const warm = board();
  writeFileSync(warm.plan, PLAN_TEXT);
  await recordPlan(warm.context, ["A-1"]);
}

const reviewState = { view: { body: "" } } as unknown as ReviewState;

test("HEY-631: a plan that takes 3 s to read does not hold the thread while a reviewer is briefed", { timeout: 60_000 }, async () => {
  await assertThreadAnswers(startOnOrdinaryPlan, () => slowTry({
    entry: { review: [{ repo: "r", url: URL }] },
    act: ({ context }) => briefOf(context, URL, reviewState),
    check: (brief) => assert.match((brief as BriefedPlan).planDecisions ?? "", /the pill says Held/),
  }));
});

test("HEY-631: nor while a run starts and its plan's steps are recorded", { timeout: 60_000 }, async () => {
  await assertThreadAnswers(startOnOrdinaryPlan, () => slowTry({
    entry: {},
    act: async ({ context }) => { await recordPlan(context, ["A-1"]); },
    check: (_result, { held }) => assert.deepEqual(held().plannedSteps?.map(({ n }) => n), [1, 2]),
  }));
});

test("HEY-631: nor while the After-merge checks are seeded from the plan", { timeout: 60_000 }, async () => {
  await assertThreadAnswers(startOnOrdinaryPlan, () => slowTry({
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
