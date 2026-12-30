/** HEY-106: after a partial merge whose remainder was held back and whose blocker has merged, the board queues the next step itself. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { fakePullUrl } from "../../plugins/fakes/code-host.ts";
import { afterMergeOf, afterPartialMerge, remainingStepOf } from "../board-view/plan-steps/after-merge.ts";
import { reasonOf } from "../board-view/run-reason.ts";
import type { Entry, Queue } from "./queue-entries-and-outcomes.ts";
import { continuationOf, nextStepRuns, queueNextStep } from "./queue-next-step.ts";

/** The step a person's Queue starts on `entry`, or null when it starts none: what {@link continuationOf} says when it names a step. */
const remainingStepRun = (entry: Parameters<typeof continuationOf>[0]) => {
  const next = continuationOf(entry);
  return next !== null && "step" in next ? next.step : null;
};


const REPO = "a11ign";
const STEP_ONE_PR = fakePullUrl(`a11ign/${REPO}`, 5776);
const OTHER_PR = fakePullUrl(`a11ign/${REPO}`, 5700);
const BLOCKER_PR = fakePullUrl(`a11ign/${REPO}`, 5770);
const PARTIAL = "step 1 of 2. What remains is step 2: the SECURITY.md change, held back while A11-547 held that file";

/** The step-2 run the board held back while A11-547 held `SECURITY.md`: queued, stacked on nothing, stashed by the round that answered step 1's pull request. */
const stashedStepTwo = (): Entry => ({
  ticket: { key: "A11-589", branch: "a11-589-security" }, repos: [REPO], model: "opus", effort: "high", planned: true, plannedRepo: REPO, projectRepo: REPO, paths: [`${REPO}:SECURITY.md`], phase: "queued", queuedAt: 50,
  steps: [{ step: 1, of: 2, prs: [STEP_ONE_PR], open: true }],
}) as unknown as Entry;

/** A11-589 as the a11ign board held it: step 1's round ended `reviewed`, with its record of step 1 still open, and the held-back step 2 in `afterRound`. `over` is set over it. */
const heldRemainder = (over: Record<string, unknown> = {}): Entry => ({
  ticket: { key: "A11-589", branch: "a11-589-security" }, repos: [REPO], model: "opus", effort: "high", planned: true, plannedRepo: REPO, projectRepo: REPO, paths: [`${REPO}:SECURITY.md`], phase: "finished", finishedAt: 100,
  outcome: { kind: "reviewed", prs: [{ repo: REPO, url: STEP_ONE_PR }] }, partial: PARTIAL, declared: { kind: "partial", remains: PARTIAL, urls: [STEP_ONE_PR] }, pullStates: { [STEP_ONE_PR]: "merged" },
  steps: [{ step: 1, of: 2, prs: [STEP_ONE_PR], open: true }], afterRound: stashedStepTwo(), ...over,
}) as unknown as Entry;

/** A11-547, the ticket that held `SECURITY.md`: finished, its pull request merged, its ticket completed. */
const blocker = (): Entry => ({
  ticket: { key: "A11-547", branch: "a11-547" }, repos: [REPO], model: "opus", effort: "high", paths: [`${REPO}:SECURITY.md`], phase: "finished", finishedAt: 90, trackerState: "completed",
  outcome: { kind: "ready-pr", prs: [{ repo: REPO, url: BLOCKER_PR }] }, pullStates: { [BLOCKER_PR]: "merged" },
}) as unknown as Entry;

const queueOf = (...entries: Entry[]): Queue => ({ entries, max: 3, paused: false }) as unknown as Queue;
const entryOf = (queue: Queue): Entry => present(queue.entries.find((entry) => entry.ticket.key === "A11-589"), "the queue entry of A11-589");

test("HEY-106: a held-back remainder whose blocker has merged is the next step the sweep selects, with step 1 recorded as merged", () => {
  const queue = queueOf(heldRemainder(), blocker());
  const [selected, ...rest] = nextStepRuns(queue);
  assert.deepEqual(rest, [], "only A11-589's remainder is selected: A11-547 declared nothing");
  assert.equal(selected.entry.ticket.key, "A11-589");
  assert.deepEqual(selected.step, { step: 1, of: 2, prs: [STEP_ONE_PR] }, "step 1 of 2 finished, on the pull request that merged, and no longer open");
});

test("HEY-106: queuing that step leaves one queued step 2, with step 1 recorded once as merged and no stash of the held-back run", () => {
  const queue = queueOf(heldRemainder(), blocker());
  const [{ entry, step }] = nextStepRuns(queue);
  const queued = queueNextStep(queue, entry.ticket.key, { step, now: 200 });
  const next = entryOf(queued);
  assert.equal(queued.entries.filter(({ ticket }) => ticket.key === "A11-589").length, 1, "one entry for the ticket");
  assert.equal(next.phase, "queued");
  assert.deepEqual(next.steps, [{ step: 1, of: 2, prs: [STEP_ONE_PR] }], "step 1 once, merged: its `open` is gone");
  assert.equal(next.afterRound, undefined, "the stash held this same step, so two copies would start it twice");
  assert.deepEqual([next.outcome, next.partial, next.pullStates], [undefined, undefined, undefined], "a fresh worker");
  assert.equal(reasonOf(next as never).line, "step 1 of 2 merged; step 2 queued");
  assert.equal(nextStepRuns(queued).length, 0, "and nothing is selected again");
});

test("HEY-106: afterPartialMerge alone still reads a recorded step 1 as the card's stall `Step 1 is not after step 1`", () => {
  assert.deepEqual(afterPartialMerge(PARTIAL, [{ step: 1, of: 2 }]), { stalled: `Partial merged: ${PARTIAL}. Step 1 is not after step 1: nothing was queued` });
});

test("HEY-106: a record of step 1 for the pull request that merged is the step merging, whether it is open or only shares the pull request", () => {
  const next = { next: { step: 2, of: 2 } };
  assert.deepEqual(afterMergeOf(heldRemainder({ steps: [{ step: 1, of: 2, prs: [STEP_ONE_PR], open: true }] })), next, "open");
  assert.deepEqual(afterMergeOf(heldRemainder({ steps: [{ step: 1, of: 2, prs: [STEP_ONE_PR] }] })), next, "a shared pull request");
  assert.deepEqual(afterMergeOf(heldRemainder({ steps: [{ step: 1, of: 2, prs: [OTHER_PR], open: true }] })), next, "an open record of the step is the step merging, whichever pull request it names");
  assert.deepEqual(afterMergeOf(heldRemainder({ partial: "step 3 of 4", steps: [{ step: 2, of: 4, prs: [OTHER_PR], open: true }] })), { next: { step: 4, of: 4 } }, "an open step below the declared one does not hide it");
});

test("HEY-106: a real regression still stalls: an earlier merged step 1 with other pull requests is not the step that merged", () => {
  const regressed = heldRemainder({ steps: [{ step: 1, of: 2, prs: [OTHER_PR] }] });
  const after = afterMergeOf(regressed);
  assert.deepEqual(after, { stalled: `Partial merged: ${PARTIAL}. Step 1 is not after step 1: nothing was queued` });
  assert.deepEqual(nextStepRuns(queueOf(regressed)), [], "the sweep queues nothing");
  assert.match(reasonOf(regressed as never).line ?? "", /Step 1 is not after step 1: nothing was queued$/, "and the card says so");
});

test("HEY-106: a stalled run whose plan has a step left still has it remaining, and a step already merged is never the one", () => {
  const regressed = heldRemainder({ steps: [{ step: 1, of: 2, prs: [OTHER_PR] }] });
  assert.deepEqual(remainingStepOf(regressed), { step: 2, of: 2 }, "the step after the highest merged one");
  assert.deepEqual(remainingStepRun(regressed), { step: 1, of: 2, prs: [STEP_ONE_PR] }, "queued as the step after step 1, with the pull requests that merged");
  assert.deepEqual(remainingStepOf(heldRemainder()), { step: 2, of: 2 }, "the case the sweep queues itself");
  const behind = heldRemainder({ partial: "step 1 of 9", steps: [{ step: 4, of: 9, prs: [OTHER_PR] }] });
  assert.deepEqual(afterMergeOf(behind), { stalled: "Partial merged: step 1 of 9. Step 1 is not after step 4: nothing was queued" });
  assert.deepEqual(remainingStepOf(behind), { step: 5, of: 9 }, "a declaration behind the record: the step after the record's highest");
});

test("HEY-106: nothing remains of the plan's last step, a plan with no steps, a declaration with no step, a parked run or a run that is not finished", () => {
  const last = heldRemainder({ partial: "step 2 of 2: the docs", steps: [{ step: 1, of: 2, prs: [OTHER_PR] }] });
  assert.equal(remainingStepOf(last), null, "the last step with Partial: the last step closes the ticket");
  assert.equal(remainingStepOf(heldRemainder({ partial: "step 3 of 2", steps: [] })), null, "an impossible step");
  assert.equal(remainingStepOf(heldRemainder({ partial: "the docs", steps: [], planSteps: 0 })), null, "a plan with no numbered steps");
  assert.equal(remainingStepOf(heldRemainder({ partial: "the docs", steps: [], planSteps: undefined })), null, "a plan not counted");
  assert.equal(remainingStepOf(heldRemainder({ phase: "queued" })), null, "a run that is queued");
  assert.equal(remainingStepOf(heldRemainder({ pullStates: { [STEP_ONE_PR]: "open" } })), null, "a pull request still open");
  assert.equal(remainingStepOf(heldRemainder({ declared: undefined })), null, "its merged bodies not read");
  assert.equal(remainingStepOf(heldRemainder({ trackerState: "completed" })), null, "a ticket the tracker is done with");
  assert.equal(remainingStepRun(heldRemainder({ workspace: "w1", pane: "w1:p1" })), null, "a parked run is released first");
});

test("HEY-106: queuing the step past a stall records the step that finished once, with every pull request it merged on", () => {
  const behind = heldRemainder({ partial: "step 1 of 3", steps: [{ step: 1, of: 3, prs: [OTHER_PR] }, { step: 2, of: 3, prs: [BLOCKER_PR] }] });
  assert.deepEqual(remainingStepOf(behind), { step: 3, of: 3 });
  const queued = queueNextStep(queueOf(behind), "A11-589", { step: present(remainingStepRun(behind), "the remaining step run of the stalled ticket"), now: 200 });
  assert.deepEqual(entryOf(queued).steps, [{ step: 1, of: 3, prs: [OTHER_PR] }, { step: 2, of: 3, prs: [BLOCKER_PR, STEP_ONE_PR] }], "step 2 stays one record");
});
