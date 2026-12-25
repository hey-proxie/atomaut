// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure: the queue and its runs are given here, and nothing is read
/** The board queues the next pass of a repeating step, ends a loop and stops at the limit of passes that merged nothing (HEY-301). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { attentionItems } from "../../mcp/needs-attention.ts";
import { listEntry } from "../queue-view/queue-view.ts";
import { currentStepOf } from "../board-view/plan-steps.ts";
import { runStatus } from "../board-view/pull-status-and-notes.ts";
import { reasonOf } from "../board-view/run-reason.ts";
import { checkedRuns } from "../checked-runs/detect.ts";
import { runPullUrls } from "./queue-declarations.ts";
import { retry, type Entry, type Queue } from "./queue-entries-and-outcomes.ts";
import { passesDue, queueNextPass } from "./queue-next-pass.ts";
import { recordPullStates } from "./queue-transitions.ts";
import { continuationOf, queueToContinue } from "./queue-next-step.ts";
import { queueOnChoice } from "./queue-rechoose.ts";
import { retryRefusal } from "./queue-retry-refusal.ts";
import { logOf } from "./run-log.ts";
import type { RunEvent } from "./run-log.types.ts";
import type { RefusedContinuation, CheckedOptions } from "./queue-next-pass.types.ts";

const url = (number: number): string => `https://github.com/a11ign/a/pull/${number}`;
const pull = (number: number) => ({ repo: "a", url: url(number) });
const EARLIER = url(7);
const OWN = url(8);
const words = (pass: number): string => `pass ${pass} of step 3 (repeats): keep measuring`;
const STEPS = [{ step: 1, of: 4, prs: [] }, { step: 2, of: 4, prs: [] }];
const QUEUED: RunEvent = { kind: "queued", model: "opus", effort: "high", planFirst: false, at: 1 };

const RUN = { ticket: { key: "HEY-1", branch: "admin/hey-1" }, repos: ["a"], model: "opus", effort: "high", phase: "finished", finishedAt: 5, trackerState: "started", steps: STEPS };

/** A pass of step 3 that merged its pull request, after one earlier pass, with `over` on top. */
const merged = (over: Record<string, unknown> = {}): Entry => ({
  ...RUN, outcome: { kind: "ready-pr", prs: [pull(8)] }, pullStates: { [OWN]: "merged" }, partial: words(2), declared: { kind: "partial", remains: words(2), urls: [OWN] },
  continues: { prs: [EARLIER], remains: words(2) }, ...over,
}) as unknown as Entry;

/**
 * Pass 3 of step 3, which ended `checked` with the loop going on.
 * @param options `over` holds fields for the run, and `outcome` fields for its outcome
 */
const checked = (options: CheckedOptions = {}): Entry => ({
  ...RUN, outcome: { kind: "checked", reason: "Nothing left to fix today.", finished: false, left: "the loop goes on", ...options.outcome }, continues: { prs: [EARLIER], remains: words(3) }, ...options.over,
}) as unknown as Entry;

/** Pass 3 of step 3, whose pull request a person closed, with `over` on top. */
const closed = (over: Record<string, unknown> = {}): Entry => ({
  ...RUN, outcome: { kind: "ready-pr", prs: [pull(8)] }, pullStates: { [OWN]: "closed" }, continues: { prs: [EARLIER], remains: words(3) }, ...over,
}) as unknown as Entry;

const queueOf = (entry: Entry, events: readonly RunEvent[] = [QUEUED]): Queue => ({ entries: [entry], max: 3, paused: false, runLog: { "HEY-1": events } }) as unknown as Queue;

/** The queue after one sweep over `queue`. */
const swept = (queue: Queue): Queue => {
  let next = queue;
  for (const due of passesDue(queue)) next = queueNextPass(next, due, 10);
  return next;
};

/** `queue` after its queued pass ended as `ended` and the sweep ran. */
const afterPass = (queue: Queue, ended: Entry): Queue => swept({ ...queue, entries: [{ ...ended, continues: queue.entries[0].continues }] });

test("HEY-301: a merged pass is replaced by a queued run for the next one, on the same plan step, with every pull request the loop merged", () => {
  const queue = swept(queueOf(merged()));
  const [next] = queue.entries;
  assert.deepEqual([next.phase, next.steps, next.continues], ["queued", STEPS, { remains: words(3), prs: [EARLIER, OWN] }]);
  assert.equal(currentStepOf(next), 3);
  assert.equal(reasonOf(next).line, "step 3 repeats: pass 3 queued");
  assert.equal(reasonOf({ ...next, phase: "running" }).line, "step 3 repeats: pass 3 running");
  assert.deepEqual(logOf(queue, "HEY-1").at(-1), { kind: "requeued", why: "next-pass", at: 10 });
});

test("HEY-301: the runs list sends what a queued pass's card is read from", () => {
  const [next] = swept(queueOf(merged())).entries;
  assert.equal(reasonOf(listEntry(next)).line, "step 3 repeats: pass 3 queued");
  assert.equal(currentStepOf(listEntry(next)), 3);
});

test("HEY-301: between the merge and the sweep the card says the board queues the next pass", () => {
  assert.equal(reasonOf(merged()).line, "step 3 repeats: pass 2 merged; the board queues the next pass");
  assert.equal(runStatus(merged()), "waiting");
});

test("HEY-301: the sweep leaves a merged pass whose bodies are unread, that is parked, or whose ticket is canceled", () => {
  for (const over of [{ declared: undefined }, { workspace: "w1" }, { trackerState: "canceled" }]) {
    const mergedQueue = queueOf(merged(over));
    assert.deepEqual(passesDue(mergedQueue), [], JSON.stringify(over));
  }
});

test("HEY-301: a `checked` that names the next step ends the loop: it is queued, with every pass's pull request on the step's record", () => {
  const [next] = swept(queueOf(checked({ over: {}, outcome: { left: "step 3 of 4 is done; the docs remain" } }))).entries;
  assert.deepEqual([next.phase, next.continues, next.steps?.at(-1)], ["queued", undefined, { step: 3, of: 4, prs: [EARLIER] }]);
});

test("HEY-301: a `checked` that says the ticket is finished queues nothing and is no continuation", () => {
  const entry = checked({ over: {}, outcome: { finished: true, left: undefined } });
  assert.deepEqual(passesDue(queueOf(entry)), []);
  assert.equal(continuationOf(entry), null);
});

test("HEY-301: a `checked` naming another step, or the plan's last one, is a pass with no progress and not the end of the loop", () => {
  for (const left of ["step 2 of 4", "step 3 of 3"]) {
    const [next] = swept(queueOf(checked({ over: {}, outcome: { left } }))).entries;
    assert.equal(next.continues?.remains, `pass 4 of step 3 (repeats): ${left}`);
  }
});

test("HEY-301: a `checked` pass with no `left` keeps the words of the pass before it", () => {
  const [next] = swept(queueOf(checked({ over: {}, outcome: { left: undefined } }))).entries;
  assert.equal(next.continues?.remains, words(4));
});

test("HEY-301: the sweep leaves a pass with no progress that a person, a planner or a review holds", () => {
  for (const over of [{ workspace: "w1" }, { review: [pull(9)] }, { talk: true }, { plan: { model: "opus" } }, { handedBack: "h" }, { trackerState: "completed" }]) {
    const checkedQueue = queueOf(checked({ over: over }));
    assert.deepEqual(passesDue(checkedQueue), [], JSON.stringify(over));
  }
});

/** Asserts that the first two passes ending as `ended` queue the next one and the third is handed to a person for `why`. */
function assertLimit(ended: Entry, why: string): void {
  const first = swept(queueOf(ended));
  const second = afterPass(first, ended);
  assert.deepEqual([first.entries[0].phase, second.entries[0].phase], ["queued", "queued"]);
  const third = afterPass(second, ended);
  const [entry] = third.entries;
  assert.equal(entry.phase, "finished");
  assert.equal(entry.handedBack, `step 3 repeats: 3 passes in a row merged nothing, the last one pass 5: ${why}. Queue the ticket to start the next pass, or close it if the loop is done`);
  assert.equal(runStatus(entry), "needs-you");
  assert.deepEqual(passesDue(third), [], "nothing more is done with it");
  assert.deepEqual(checkedRuns(third), [], "and the checked runs list it no second time");
  const items = attentionItems({ asks: [], queue: third, health: null as never }, 100).filter(({ key }) => key === "HEY-1");
  assert.deepEqual(items.map(({ kind, act }) => [kind, act]), [["needs-you", 'queue(keys: ["HEY-1"]) starts the next pass; or close the ticket if the loop is done']]);
}

test("HEY-301: the third `checked` pass in a row asks a person", () => {
  assertLimit(checked({ over: {}, outcome: { left: undefined } }), "Nothing left to fix today");
});

test("HEY-301: the third pass in a row whose pull requests closed unmerged asks a person", () => {
  assertLimit(closed(), "its pull requests closed unmerged");
});

test("HEY-301: a merge starts the count of passes with no progress again", () => {
  const spent: RunEvent[] = [QUEUED, { kind: "requeued", why: "next-pass", at: 2 }, { kind: "requeued", why: "next-pass", at: 3 }];
  const sweptSpent = swept(queueOf(checked(), spent));
  assert.equal(sweptSpent.entries[0].phase, "finished", "the control: the limit is reached");
  const afterMerge: RunEvent[] = [...spent, { kind: "merged", url: OWN, at: 4 }, { kind: "requeued", why: "next-pass", at: 5 }];
  const sweptAfterMerge = swept(queueOf(checked(), afterMerge));
  assert.equal(sweptAfterMerge.entries[0].phase, "queued");
});

test("HEY-301: retries and review rounds are no passes", () => {
  const events: RunEvent[] = [QUEUED, { kind: "requeued", why: "retry", at: 2 }, { kind: "requeued", why: "retry", at: 3 }, { kind: "round", cause: "feedback", reason: null, at: 4 }];
  const sweptEvents = swept(queueOf(checked(), events));
  assert.equal(sweptEvents.entries[0].phase, "queued");
});

const CHOICE = { tickets: [{ key: "HEY-1" } as never], choice: { model: "opus", effort: "high" }, now: 20, planFirst: null, keepExisting: true };

test("HEY-301: queue starts the next pass on a merged pass", () => {
  const { queue, choices } = queueOnChoice(queueOf(merged()), CHOICE);
  assert.deepEqual([choices[0].outcome, choices[0].remains, choices[0].merged], ["next-step", words(3), [EARLIER, OWN]]);
  assert.equal(queue.entries[0].phase, "queued");
});

test("HEY-301: queue starts the next pass at the limit, and the count starts again", () => {
  const spent: RunEvent[] = [QUEUED, { kind: "requeued", why: "next-pass", at: 2 }, { kind: "requeued", why: "next-pass", at: 3 }];
  const handed = swept(queueOf(checked({ over: {}, outcome: { left: undefined } }), spent));
  assert.equal(queueToContinue(handed.entries[0]), `HEY-1's last pass merged nothing: queue it to start what remains (${words(4)})`);
  assert.equal(retryRefusal(closed()), `HEY-1's last pass merged nothing: queue it to start what remains (${words(4)})`);
  const { queue, choices } = queueOnChoice(handed, CHOICE);
  assert.equal(choices[0].outcome, "next-step");
  assert.deepEqual([queue.entries[0].phase, queue.entries[0].handedBack], ["queued", undefined]);
  assert.equal(afterPass(queue, checked()).entries[0].phase, "queued", "one pass with nothing merged since the queue");
});

test("HEY-301: queue refuses a parked or canceled pass with no progress", () => {
  assert.match((continuationOf(checked({ over: { workspace: "w1" } })) as RefusedContinuation).refused, /still holds its workspace/);
  assert.match((continuationOf(closed({ trackerState: "canceled" })) as RefusedContinuation).refused, /canceled/);
});

test("HEY-301: an earlier pass's merged pull request the tracker still links is no pull request of the new pass", () => {
  assert.deepEqual(runPullUrls(merged({ pullStates: { [EARLIER]: "merged", [OWN]: "merged" } })), [OWN]);
});

test("HEY-301: an earlier pass's merge the log no longer holds is not logged as new, so it does not start the count again", () => {
  const entry = checked();
  const recorded = recordPullStates(queueOf(entry), new Map([["HEY-1", { [EARLIER]: "merged" }]]), 9);
  assert.deepEqual(logOf(recorded, "HEY-1"), [QUEUED]);
});

test("HEY-301: a `checked` pass that left a pull request open is left as it is", () => {
  const entry = checked({ over: { opened: [pull(8)], pullStates: { [OWN]: "open" } } });
  assert.deepEqual(passesDue(queueOf(entry)), []);
  assert.equal(continuationOf(entry), null);
});

/** Pass 3 of step 3, whose run ended with no outcome. */
const CRASHED = checked({ over: { outcome: { kind: "no-outcome" } } });

test("HEY-301: a pass a person or the board retries is still that pass", () => {
  for (const why of ["retry", "crash-retry", "network-recovered", "fallback"] as const) {
    const [again] = retry(queueOf(CRASHED), "HEY-1", { now: 10, why }).entries;
    assert.deepEqual([again.phase, again.continues, currentStepOf(again)], ["queued", { prs: [EARLIER], remains: words(3) }, 3], why);
  }
});

test("HEY-301: a retried pass counts towards the limit as the pass it is", () => {
  const spent: RunEvent[] = [QUEUED, { kind: "requeued", why: "next-pass", at: 2 }, { kind: "requeued", why: "next-pass", at: 3 }];
  const retried = retry(queueOf(CRASHED, spent), "HEY-1", { now: 10 });
  assert.match(afterPass(retried, checked()).entries[0].handedBack ?? "", /3 passes in a row merged nothing, the last one pass 3:/);
});
