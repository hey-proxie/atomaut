import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { overlapWait } from "../../board-view/file-holds/overlap-hold.ts";
import { runStatus } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import { openPulls } from "../../board-view/view-types-and-filters.ts";
import { finishedWith, ticketOf } from "../../pull-reading/kept-pulls-fixture.ts";
import { enqueue, type Entry, find, type Queue, replace } from "../queue-entries-and-outcomes.ts";
import { reviewRound } from "../queue-entries-and-outcomes/resumed-rounds.ts";
import { resumeQueue } from "../queue-transitions.ts";
import { logEvent, logOf } from "../run-log.ts";
import { nextStepRuns, queueNextStep } from "../steps/queue-next-step.ts";
import { roundSettled, settleRoundPulls } from "./queue-round-pulls.ts";

const REPO = "announcement-emulator";
const MIDDLEWARE_PULL = `https://github.com/a11ign/${REPO}/pull/18`;
const SIBLING_PULL = `https://github.com/a11ign/${REPO}/pull/19`;
const KEY = "A11-232";
const NOW = 1_000_000;

/**
 * `KEY` finished on `urls` and queued again as a review round on them, as the watch queues one for feedback.
 * @param urls the pull request urls the round answers
 * @param more fields set on the finished run before it is queued again
 * @param partial the remaining steps of the run, when it was partial
 */
function roundOn(urls: readonly string[], more: Partial<Entry> = {}, partial?: string): Queue {
  const prs = urls.map((url) => ({ repo: REPO, url }));
  const finished = finishedWith(KEY, { kind: "ready-pr", prs, ...(partial !== undefined && { partial }) }, { at: NOW - 100 });
  return replace(finished, KEY, (entry) => ({ ...reviewRound({ ...entry, ...more }, prs, NOW - 50), pullFiles: { [MIDDLEWARE_PULL]: ["middleware/package.json"] } }));
}

test("A11-298: a pull request that merged is no longer open for the round and stops counting, and the one still open stays", () => {
  const settled = settleRoundPulls(roundOn([MIDDLEWARE_PULL, SIBLING_PULL]), KEY, { states: { [MIDDLEWARE_PULL]: "merged", [SIBLING_PULL]: "open" }, now: NOW });
  const round = present(find(settled, KEY), "the queue entry of the round's ticket");
  assert.equal(round.phase, "queued");
  assert.deepEqual(openPulls(round).map(({ url }) => url), [SIBLING_PULL]);
  assert.deepEqual(round.review?.map(({ url }) => url), [MIDDLEWARE_PULL, SIBLING_PULL], "the round's record of what it answers keeps both, so a pull request closed with work is still listed");
  assert.deepEqual(logOf(settled, KEY).filter((event) => event.kind === "merged").map((event) => (event.kind === "merged" ? event.url : "")), [MIDDLEWARE_PULL]);
});

test("A11-298: a pull request settled once is not settled again, and the last one to end drops the round with all of them judged", () => {
  const once = settleRoundPulls(roundOn([MIDDLEWARE_PULL, SIBLING_PULL]), KEY, { states: { [MIDDLEWARE_PULL]: "merged", [SIBLING_PULL]: "open" }, now: NOW });
  assert.equal(roundSettled(once, KEY, { [MIDDLEWARE_PULL]: "merged", [SIBLING_PULL]: "open" }), null);
  const dropped = present(find(settleRoundPulls(once, KEY, { states: { [MIDDLEWARE_PULL]: "merged", [SIBLING_PULL]: "closed" }, now: NOW + 1 }), KEY), "the dropped queue entry of the ticket");
  assert.deepEqual([dropped.phase, dropped.pullStates], ["finished", { [MIDDLEWARE_PULL]: "merged", [SIBLING_PULL]: "closed" }]);
  assert.equal(runStatus(dropped, [dropped]), "completed", "one merged: the ticket's work landed");
});

test("A11-298: a round whose only pull request merged holds nothing: the ticket queued behind its files is no longer held", () => {
  const waiting = { ...resumeQueue(enqueue(roundOn([MIDDLEWARE_PULL]), [ticketOf("A11-229")], { choice: { model: "sonnet", effort: "high" }, now: 1 })) };
  const queue = replace(waiting, "A11-229", (entry) => ({ ...entry, paths: [`${REPO}:middleware/package.json`] }));
  const queueEntry = present(find(queue, "A11-229"), "the queue entry of A11-229");
  assert.equal(overlapWait(queueEntry, queue.entries)?.key, KEY, "held while #18 is taken to be open: the incident");
  const settled = settleRoundPulls(queue, KEY, { states: { [MIDDLEWARE_PULL]: "merged" }, now: NOW });
  const settledQueueEntry = present(find(settled, "A11-229"), "the settled queue entry of A11-229");
  assert.equal(overlapWait(settledQueueEntry, settled.entries), null, "and free once it is read merged");
});

test("A11-298: a round left with no open pull request is dropped to the finished run it continued, which the sweep completes", () => {
  const settled = settleRoundPulls(roundOn([MIDDLEWARE_PULL]), KEY, { states: { [MIDDLEWARE_PULL]: "merged" }, now: NOW });
  const run = present(find(settled, KEY), "the queue entry of the round's ticket");
  assert.deepEqual([run.phase, run.outcome, run.pullStates, run.finishedAt], ["finished", { kind: "reviewed", prs: [{ repo: REPO, url: MIDDLEWARE_PULL }] }, { [MIDDLEWARE_PULL]: "merged" }, NOW]);
  assert.equal(runStatus(run, settled.entries), "completed");
  assert.equal(logOf(settled, KEY).filter((event) => event.kind === "merged").length, 1, "the merge is logged once");
});

test("A11-298: a round whose pull requests were all closed unmerged is dropped as a cancelled run, not a completed one", () => {
  const settled = settleRoundPulls(roundOn([MIDDLEWARE_PULL, SIBLING_PULL]), KEY, { states: { [MIDDLEWARE_PULL]: "closed", [SIBLING_PULL]: "closed" }, now: NOW });
  const cancelledRun = present(find(settled, KEY), "the queue entry of the round's ticket");
  assert.equal(runStatus(cancelledRun, settled.entries), "cancelled");
});

test("A11-298: a dropped round of a partial run is queued for its next step once the merged body is read", () => {
  const dropped = settleRoundPulls(roundOn([MIDDLEWARE_PULL], {}, "step 2 of 3"), KEY, { states: { [MIDDLEWARE_PULL]: "merged" }, now: NOW });
  const read = replace(dropped, KEY, (entry) => ({ ...entry, declared: { kind: "partial", remains: "step 2 of 3", urls: [MIDDLEWARE_PULL] } }));
  const [{ entry, step }] = nextStepRuns(read);
  assert.equal(entry.ticket.key, KEY);
  const queued = present(find(queueNextStep(read, KEY, { step, now: NOW + 1 }), KEY), "the next-step queue entry of the ticket");
  assert.deepEqual([queued.phase, queued.review], ["queued", undefined]);
});

test("A11-298: a round whose pull requests are all open, or a run that is no queued round, is left as it is", () => {
  const open = roundOn([MIDDLEWARE_PULL]);
  assert.equal(settleRoundPulls(open, KEY, { states: { [MIDDLEWARE_PULL]: "open" }, now: NOW }), open);
  assert.equal(settleRoundPulls(open, KEY, { states: {}, now: NOW }), open, "a state the host could not say changes nothing");
  const talk = replace(open, KEY, (entry) => ({ ...entry, talk: true }));
  assert.equal(settleRoundPulls(talk, KEY, { states: { [MIDDLEWARE_PULL]: "merged" }, now: NOW }), talk, "a talk session is a person's, and keeps the pull requests it borrowed");
  const finished = finishedWith(KEY, { kind: "ready-pr", prs: [{ repo: REPO, url: MIDDLEWARE_PULL }] }, { at: NOW });
  assert.equal(settleRoundPulls(finished, KEY, { states: { [MIDDLEWARE_PULL]: "merged" }, now: NOW }), finished, "a finished run's pull requests are the tracker sweep's");
});

/**
 * The kinds of `KEY`'s log in `queue`, in order, with a dropped round's cause and reason.
 * @param queue the queue to read `KEY`'s log from
 */
const trail = (queue: Queue) => logOf(queue, KEY).map((event) => (event.kind === "round-dropped" ? [event.kind, event.cause, event.reason] : event.kind));

test("HEY-196: a Decisions round whose pull requests all merge is logged as dropped, with the cause and reason that queued it, before it finishes", () => {
  const queued = logEvent(roundOn([MIDDLEWARE_PULL, SIBLING_PULL]), KEY, { at: NOW - 40, body: { kind: "round", cause: "decisions", reason: "Decisions: use a queue" } });
  const dropped = settleRoundPulls(queued, KEY, { states: { [MIDDLEWARE_PULL]: "merged", [SIBLING_PULL]: "merged" }, now: NOW });
  assert.deepEqual(trail(dropped).slice(-4), ["merged", "merged", ["round-dropped", "decisions", "Decisions: use a queue"], "finished"]);
});

test("HEY-196: a round dropped with no `round` event in its log, or after a `started` one, has no cause or reason", () => {
  const states = { [MIDDLEWARE_PULL]: "merged" } as const;
  const settled = settleRoundPulls(roundOn([MIDDLEWARE_PULL]), KEY, { states, now: NOW });
  assert.deepEqual(trail(settled).filter((kind) => typeof kind !== "string"), [["round-dropped", null, null]]);
  const ran = logEvent(logEvent(roundOn([MIDDLEWARE_PULL]), KEY, { at: NOW - 40, body: { kind: "round", cause: "feedback", reason: "old" } }), KEY, { at: NOW - 30, body: { kind: "started", model: "m", effort: "e", instance: null } });
  assert.deepEqual(trail(settleRoundPulls(ran, KEY, { states, now: NOW })).filter((kind) => typeof kind !== "string"), [["round-dropped", null, null]]);
});

test("HEY-196: a round that is only settled, with a pull request still open, logs no `round-dropped`", () => {
  const settled = settleRoundPulls(roundOn([MIDDLEWARE_PULL, SIBLING_PULL]), KEY, { states: { [MIDDLEWARE_PULL]: "merged", [SIBLING_PULL]: "open" }, now: NOW });
  assert.equal(logOf(settled, KEY).some((event) => event.kind === "round-dropped"), false);
});
