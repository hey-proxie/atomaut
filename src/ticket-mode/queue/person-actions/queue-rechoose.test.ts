/** A11-543: queuing a ticket already on the board changes its model and effort, or says plainly that it did not. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { testEach } from "../../../lib/test-each.ts";
import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import { stalledAfterMerge } from "../../board-view/steps/plan-steps/after-merge.ts";
import { isFilledTicket } from "../../filled-tickets/filled.ts";
import { finishedWith, ticketOf } from "../../pull-reading/kept-pulls-fixture.ts";
import { emptyQueue } from "../../queue-store/queue.ts";
import { enqueue, type Entry, find, type Queue, replace } from "../queue-entries-and-outcomes.ts";
import { reviewRound } from "../queue-entries-and-outcomes/resumed-rounds.ts";
import { markRunning, markStarting } from "../queue-transitions.ts";
import { logEvent, logOf, markQueuedBy } from "../run-log.ts";
import { queueOnChoice, rechoose } from "./queue-rechoose.ts";
import type { QueueRequest } from "./queue-rechoose.types.ts";

const KEY = "A11-528";
const OPUS = { model: "opus", effort: "medium" };
const SONNET = { model: "sonnet", effort: "high" };
const NOW = 5000;

/** A queue request for `tickets` on `SONNET`, with no plan first. */
const request = (tickets: readonly Ticket[]): QueueRequest => ({ tickets, choice: SONNET, now: NOW, planFirst: null });

/** `KEY` queued on `OPUS`, in a batch, behind a blocker, with a plan and paths: everything a re-queue must keep. */
const queued = (): Queue => replace(enqueue(emptyQueue(3), [ticketOf(KEY)], { choice: OPUS, now: 1000 }), KEY, (entry) => ({
  ...entry, batch: "b1000-0", plan: { model: "opus", effort: "high" }, paths: ["src/a.ts"], waitsOn: [{ key: "A11-500", state: "started", status: "In Progress" }],
}) as typeof entry);

test("a queued ticket queued again on another model reads the new one, keeps its batch, blockers, plan and paths, and logs the old and the new", () => {
  const before = present(find(queued(), KEY), "the queue entry of the ticket before");
  const { queue, result } = rechoose(queued(), { key: KEY, choice: SONNET, now: NOW });
  const entry = present(find(queue, KEY), "the queue entry of the ticket after rechoosing");
  assert.deepEqual([entry.model, entry.effort, result?.outcome, result?.from], ["sonnet", "high", "changed", OPUS]);
  assert.deepEqual({ ...entry, model: before.model, effort: before.effort }, before, "only the model and effort differ");
  assert.deepEqual(logOf(queue, KEY).at(-1), { kind: "requeued", why: "choice", from: OPUS, to: SONNET, at: NOW });
});

test("a running ticket queued again keeps the record's new choice for its next round, and says so", () => {
  const running = markRunning(markStarting(queued(), KEY, { now: 2000 }), KEY, { workspace: "w1", pane: "w1:p1" });
  const { queue, result } = rechoose(running, { key: KEY, choice: SONNET, now: NOW });
  const entry = present(find(queue, KEY), "the queue entry of the ticket after rechoosing");
  assert.deepEqual([result?.outcome, entry.model, entry.effort, entry.phase], ["next-round", "sonnet", "high", "running"]);
  assert.deepEqual(logOf(queue, KEY).at(-1), { kind: "requeued", why: "choice", from: OPUS, to: SONNET, next: true, at: NOW });
  const round = reviewRound(entry, [], NOW);
  assert.deepEqual([round.model, round.effort], ["sonnet", "high"]);
});

test("a finished ticket rechosen takes the new choice from its next round", () => {
  const finished = finishedWith(KEY, { kind: "checked", reason: "r" }, { at: 3000 });
  const { queue, result } = rechoose(finished, { key: KEY, choice: { model: "opus", effort: "max" }, now: NOW });
  assert.deepEqual([result?.outcome, present(find(queue, KEY), "the queue entry of the ticket after rechoosing").model, present(find(queue, KEY), "the queue entry of the ticket after rechoosing").effort, logOf(queue, KEY).at(-1)?.kind === "requeued" && logOf(queue, KEY).at(-1)], ["next-round", "opus", "max",
    { kind: "requeued", why: "choice", from: SONNET, to: { model: "opus", effort: "max" }, next: true, at: NOW }]);
});

test("a ticket queued again on the choice it already has is unchanged, and logs nothing", () => {
  const same = replace(queued(), KEY, (entry) => ({ ...entry, ...SONNET }));
  const { queue, result } = rechoose(same, { key: KEY, choice: SONNET, now: NOW });
  assert.deepEqual([result?.outcome, queue === same, logOf(queue, KEY).length], ["unchanged", true, 1]);
});

test("a changed effort alone is a change, and a key not on the queue is left alone", () => {
  const { queue, result } = rechoose(queued(), { key: KEY, choice: { model: "opus", effort: "high" }, now: NOW });
  assert.deepEqual([result?.outcome, present(find(queue, KEY), "the queue entry of the ticket after rechoosing").model, present(find(queue, KEY), "the queue entry of the ticket after rechoosing").effort], ["changed", "opus", "high"]);
  assert.deepEqual(rechoose(queued(), { key: "A11-1", choice: SONNET, now: NOW }), { queue: queued(), result: undefined });
});

test("queueOnChoice adds a new ticket, changes one that is queued, and answers each from the queue it leaves", () => {
  const { queue, choices } = queueOnChoice(queued(), request([ticketOf(KEY), ticketOf("A11-529")]));
  assert.deepEqual(choices, [{ key: KEY, outcome: "changed", ...SONNET, from: OPUS }, { key: "A11-529", outcome: "queued", ...SONNET }]);
  assert.deepEqual(queue.entries.map(({ ticket, model, effort }) => [ticket.key, model, effort]), [[KEY, "sonnet", "high"], ["A11-529", "sonnet", "high"]]);
  const requested = request([ticketOf(KEY)]);
  assert.deepEqual(queueOnChoice(queue, requested).choices, [{ key: KEY, outcome: "unchanged", ...SONNET }]);
});

test("queueOnChoice refuses a parent whole, so a ticket already queued is not changed either", () => {
  const parent = { ...ticketOf("A11-600"), children: ["A11-601"] };
  assert.throws(() => queueOnChoice(queued(), request([ticketOf(KEY), parent])), /A11-600 has 1 open sub-issue/);
});

test("queueOnChoice with keepExisting leaves a ticket already queued on its own choice and says it is unchanged, while a new ticket takes the choice", () => {
  const { queue, choices } = queueOnChoice(queued(), { ...request([ticketOf(KEY), ticketOf("A11-529")]), keepExisting: true });
  assert.deepEqual(choices, [{ key: KEY, outcome: "unchanged", ...OPUS }, { key: "A11-529", outcome: "queued", ...SONNET }]);
  assert.deepEqual([present(find(queue, KEY), "the queue entry of the ticket after rechoosing").model, logOf(queue, KEY).length], ["opus", 1]);
});

const STEP_ONE_PR = "https://github.com/a11ign/a11ign/pull/5776";
const OTHER_PR = "https://github.com/a11ign/a11ign/pull/5700";

/** `KEY` finished on a pull request that merged as step 1 of 2, its merged body read: the board has queued nothing, and `over` is set over the entry. */
const partlyMerged = (over: Partial<Entry> = {}): Queue => replace(finishedWith(KEY, { kind: "reviewed", prs: [{ repo: "a11ign/a11ign", url: STEP_ONE_PR }] }, { at: 3000 }), KEY, (entry) => ({
  ...entry, partial: "step 1 of 2. What remains is step 2", declared: { kind: "partial", remains: "step 2", urls: [STEP_ONE_PR] }, pullStates: { [STEP_ONE_PR]: "merged" },
  steps: [{ step: 1, of: 2, prs: [STEP_ONE_PR], open: true }], ...over,
}) as typeof entry);

test("HEY-106: queue on a finished ticket with a step left queues that step, on the choice it has, and says which step", () => {
  const stalled = partlyMerged({ steps: [{ step: 1, of: 2, prs: [OTHER_PR] }] });
  const stalledQueueEntry = present(find(stalled, KEY), "the stalled queue entry of the ticket");
  assert.equal(stalledAfterMerge(stalledQueueEntry), "Partial merged: step 1 of 2. What remains is step 2. Step 1 is not after step 1: nothing was queued", "POSITIVE CONTROL: the board stalled on it");
  const whenQueued = (from: Queue): Entry => {
    const { queue, choices } = queueOnChoice(from, { ...request([ticketOf(KEY)]), keepExisting: true });
    assert.deepEqual(choices, [{ key: KEY, outcome: "next-step", ...SONNET, step: { step: 2, of: 2 } }]);
    assert.deepEqual(logOf(queue, KEY).at(-1), { kind: "requeued", why: "next-step", at: NOW });
    return present(find(queue, KEY), "the queue entry of the ticket after rechoosing");
  };
  const merged = whenQueued(partlyMerged());
  assert.deepEqual([merged.phase, merged.steps, merged.partial], ["queued", [{ step: 1, of: 2, prs: [STEP_ONE_PR] }], undefined]);
  assert.deepEqual(whenQueued(stalled).steps, [{ step: 1, of: 2, prs: [OTHER_PR, STEP_ONE_PR] }], "a step 1 of other pull requests keeps them, and is one record");
});

test("HEY-106: queue on a finished ticket with a step left, on another model, queues the step on it and says what the record held", () => {
  const same = queueOnChoice(partlyMerged(), request([ticketOf(KEY)]));
  assert.deepEqual(same.choices, [{ key: KEY, outcome: "next-step", ...SONNET, step: { step: 2, of: 2 } }], "the record's own choice: nothing to say of a change");
  const other = queueOnChoice(partlyMerged(), { ...request([ticketOf(KEY)]), choice: { model: "opus", effort: "max" } });
  const entry = present(find(other.queue, KEY), "the other-model queue entry of the ticket");
  assert.deepEqual(other.choices, [{ key: KEY, outcome: "next-step", model: "opus", effort: "max", from: SONNET, step: { step: 2, of: 2 } }]);
  assert.deepEqual([entry.model, entry.effort, entry.phase], ["opus", "max", "queued"], "the step starts on the choice");
});

test("HEY-106: queue on a finished ticket with no step left queues nothing and says why: a Closes merge, else that a finished run is not queued", () => {
  const closed = partlyMerged({ declared: { kind: "closes", urls: [STEP_ONE_PR] } });
  const refused = queueOnChoice(closed, { ...request([ticketOf(KEY)]), keepExisting: true });
  assert.deepEqual(refused.choices, [{ key: KEY, outcome: "finished", ...SONNET, why: `${KEY}'s merged pull requests declared Closes, so they were reviewed as the whole ticket: file what remains as its own ticket` }]);
  assert.deepEqual(find(refused.queue, KEY), find(closed, KEY), "nothing changed");
  const ended = queueOnChoice(finishedWith(KEY, { kind: "checked", reason: "r" }, { at: 3000 }), { ...request([ticketOf(KEY)]), keepExisting: true });
  assert.deepEqual(ended.choices, [{ key: KEY, outcome: "finished", ...SONNET, why: "its run is finished (checked); queue starts no finished run" }]);
});

test("HEY-225: queue on a finished ticket whose last step declared Partial queues what remains, with what merged (HEY-106 stalled it)", () => {
  const last = partlyMerged({ partial: "step 2 of 2: the docs", steps: [{ step: 1, of: 2, prs: [OTHER_PR] }] });
  const continued = queueOnChoice(last, { ...request([ticketOf(KEY)]), keepExisting: true });
  assert.deepEqual(continued.choices, [{ key: KEY, outcome: "next-step", ...SONNET, remains: "step 2 of 2: the docs", merged: [STEP_ONE_PR] }]);
  assert.deepEqual([find(continued.queue, KEY)?.phase, find(continued.queue, KEY)?.continues], ["queued", { prs: [STEP_ONE_PR], remains: "step 2 of 2: the docs" }]);
});

test("HEY-106: queue on a finished ticket with no step left, on another model, stores the choice for its next round, and says so", () => {
  const finished = finishedWith(KEY, { kind: "checked", reason: "r" }, { at: 3000 });
  const { queue, choices } = queueOnChoice(finished, { ...request([ticketOf(KEY)]), choice: { model: "opus", effort: "max" } });
  assert.deepEqual(choices, [{ key: KEY, outcome: "finished", model: "opus", effort: "max", from: SONNET,
    why: "its run is finished (checked); queue starts no finished run; opus at max effort is stored and applies from its next round" }]);
  assert.deepEqual([present(find(queue, KEY), "the queue entry of the ticket after rechoosing").phase, present(find(queue, KEY), "the queue entry of the ticket after rechoosing").model], ["finished", "opus"]);
});

test("HEY-106: a finished ticket queued on the choice it has is never answered unchanged, which would read as already queued", () => {
  const answers = [finishedWith(KEY, { kind: "checked", reason: "r" }, { at: 3000 }), partlyMerged()].map((from) => queueOnChoice(from, request([ticketOf(KEY)])).choices[0].outcome);
  assert.deepEqual(answers, ["finished", "next-step"]);
});

/** `queue` with `KEY` marked as filled: queued by the board's idle fill. */
const filledByTheBoard = (queue: Queue = queued()): Queue => markQueuedBy(queue, [KEY], { by: "board", reason: "idle-fill" });

testEach("HEY-632: a person's queue takes over a ticket the board had filled, and the answer says so", [
  { name: "the same model", over: { choice: OPUS }, outcome: "unchanged" },
  { name: "another model", over: {}, outcome: "changed" },
  { name: "keeping its choice", over: { keepExisting: true }, outcome: "unchanged" },
], ({ over, outcome }) => {
  const { queue, choices } = queueOnChoice(filledByTheBoard(), { ...request([ticketOf(KEY)]), byPerson: true, ...over });
  assert.deepEqual([choices[0].outcome, choices[0].takenOver, isFilledTicket(queue, KEY)], [outcome, true, false]);
});

test("HEY-632: queuing a finished filled run's next step for a person takes it over", () => {
  const { queue, choices } = queueOnChoice(filledByTheBoard(partlyMerged()), { ...request([ticketOf(KEY)]), byPerson: true });
  assert.deepEqual([choices[0].outcome, choices[0].takenOver, isFilledTicket(queue, KEY)], ["next-step", true, false]);
});

test("HEY-632: a filled ticket that was taken off the board and is queued again is a new one, not taken over", () => {
  const removed = { ...filledByTheBoard(), entries: [] };
  const { choices } = queueOnChoice(removed, { ...request([ticketOf(KEY)]), byPerson: true });
  assert.deepEqual([choices[0].outcome, Object.hasOwn(choices[0], "takenOver")], ["queued", false]);
});

test("HEY-632: taking a ticket over marks its newest queueing only, and keeps the older one as it was", () => {
  const twice = logEvent(filledByTheBoard(), KEY, { at: NOW, body: { kind: "queued", model: "sonnet", effort: "high", planFirst: false, by: "board", reason: "idle-fill" } });
  const { queue } = queueOnChoice(twice, { ...request([ticketOf(KEY)]), byPerson: true });
  assert.deepEqual(logOf(queue, KEY).flatMap((event) => (event.kind === "queued" ? [event.taken] : [])), [undefined, true]);
});

testEach("HEY-632: nothing is taken over by the board's own queueing, from a finished run with nothing left, or from a person's ticket", [
  { name: "the operator run", from: () => filledByTheBoard(), byPerson: false, isFilled: true },
  { name: "a finished run", from: () => filledByTheBoard(finishedWith(KEY, { kind: "checked", reason: "r" }, { at: 3000 })), byPerson: true, isFilled: true },
  { name: "a person's ticket", from: queued, byPerson: true, isFilled: false },
], ({ from, byPerson, isFilled }) => {
  const { queue, choices } = queueOnChoice(from(), { ...request([ticketOf(KEY)]), byPerson });
  assert.deepEqual([Object.hasOwn(choices[0], "takenOver"), isFilledTicket(queue, KEY)], [false, isFilled]);
});
