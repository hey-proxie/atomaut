import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { waitNote } from "../board-view/pull-status-and-notes/waits-text.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { enqueue, find } from "../queue/queue-entries-and-outcomes.ts";
import { reviewRound } from "../queue/queue-entries-and-outcomes/resumed-rounds.ts";
import { markRunning, markStarting, MAX_FEEDBACK_ROUNDS, resumeQueue } from "../queue/queue-transitions.ts";
import { logOf } from "../queue/run-log.ts";
import { doesResumeStoppedSession } from "../queue/waits/queue-blocker-wait.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { nextStarts } from "../queue-store/queue/starts.ts";
import { ageHolds, isCiHeld, requeueForCiHold, tellFinishedRun } from "./hold.ts";

const ticket = () => ({ key: "NBF-1", title: "NBF-1", description: "", url: "https://linear.app/x/NBF-1", branch: "nbf-1", status: "Backlog", statusOrder: 0, team: "NBF", project: null, priority: 0 }) as Ticket;
const REASON = "Held: CI ~640 min, over twice this ticket's budget of 300";

/** NBF-1 running in workspace w1 with the session s1 recorded, as a live run has. */
const running = (): Queue => {
  const queued = resumeQueue(enqueue(emptyQueue(3), [ticket()], { choice: { model: "sonnet", effort: "high" }, now: 0 }));
  return markRunning(markStarting(queued, "NBF-1", { now: 5 }), "NBF-1", { workspace: "w1", pane: "w1:p1" });
};
const held = () => requeueForCiHold(running(), "NBF-1", { reason: REASON, now: 100, session: "s1" });

test("A11-261: a live run is stopped and queued again with its session, the reason, and nothing its agent held", () => {
  const entry = present(find(held(), "NBF-1"), "the held queue entry of NBF-1");
  assert.equal(entry.phase, "queued");
  assert.equal(entry.session, "s1");
  assert.deepEqual(entry.ciHold, { reason: REASON, at: 100, passes: 0 });
  assert.deepEqual([entry.workspace, entry.pane, entry.startedAt], [undefined, undefined, undefined]);
  assert.equal(entry.ciSince, 5, "the run's CI still counts from its first start");
  assert.deepEqual(logOf(held(), "NBF-1").at(-1), { kind: "requeued", why: "ci-budget", at: 100 });
});

test("A11-261: a run that is not live is not stopped", () => {
  const queued = resumeQueue(enqueue(emptyQueue(3), [ticket()], { choice: { model: "sonnet", effort: "high" }, now: 0 }));
  assert.equal(requeueForCiHold(queued, "NBF-1", { reason: REASON, now: 100 }), queued);
});

test("A11-261: the queued run is held back through two passes of the board, and starts on the third", () => {
  let queue = held();
  assert.deepEqual(nextStarts(queue, { load: 1, cores: 14 }), [], "the pass that queued it");
  queue = ageHolds(queue);
  const queueEntry = present(find(queue, "NBF-1"), "the queue entry of NBF-1");
  assert.equal(isCiHeld(queueEntry), true);
  assert.deepEqual(nextStarts(queue, { load: 1, cores: 14 }), [], "the next pass: held, and the reason is shown");
  queue = ageHolds(queue);
  const releasedEntry = present(find(queue, "NBF-1"), "the queue entry of NBF-1");
  assert.equal(isCiHeld(releasedEntry), false);
  assert.deepEqual(nextStarts(queue, { load: 1, cores: 14 }).map((entry) => entry.ticket.key), ["NBF-1"], "the one after: released, with no person's hand");
  assert.equal(present(find(queue, "NBF-1"), "the queue entry of NBF-1").ciHold?.reason, REASON, "the reason stays for the brief");
});

test("A11-261: the card says why a held run waits, until it is released", () => {
  const queue = held();
  const heldEntry = present(find(queue, "NBF-1"), "the queue entry of NBF-1");
  assert.equal(waitNote(heldEntry, queue.entries), REASON);
  const aged = ageHolds(ageHolds(queue));
  const agedQueueEntry = present(find(aged, "NBF-1"), "the aged queue entry of NBF-1");
  assert.equal(waitNote(agedQueueEntry, queue.entries), null);
});

test("A11-261: a held run resumes its session when it starts", () => {
  const stopped = present(find(held(), "NBF-1"), "the held queue entry of NBF-1");
  const live = present(find(running(), "NBF-1"), "the running queue entry of NBF-1");
  assert.equal(doesResumeStoppedSession(stopped), true);
  assert.equal(doesResumeStoppedSession(live), false);
});

test("A11-261: the round that follows a hold is logged as a ci-budget round, drops the hold, and counts toward no cap", () => {
  const aged = ageHolds(ageHolds(held()));
  const queue = markStarting(aged, "NBF-1", { now: 200 });
  const entry = present(find(queue, "NBF-1"), "the queue entry of NBF-1");
  assert.equal(entry.ciHold, undefined);
  assert.equal(entry.rounds, undefined, `the cap of ${MAX_FEEDBACK_ROUNDS} is for review findings, and a hold is not one`);
  assert.deepEqual(logOf(queue, "NBF-1").at(-1), { kind: "round", cause: "ci-budget", reason: REASON, at: 200 });
  assert.equal(entry.ciSince, 5, "a round keeps the run's first start");
});

/** NBF-1 finished on a pull request, as a run Ready to merge is. */
const finishedRun = (): Queue => {
  const live = running();
  return { ...live, entries: live.entries.map((entry) => ({ ...entry, phase: "finished" as const, finishedAt: 50, outcome: { kind: "ready-pr" as const, prs: [{ repo: "r", url: "https://github.com/a/r/pull/1" }] } })) };
};

test("A11-261: a finished run is not stopped and nothing holds it: it is told the reason, which its next round, whoever starts it, carries into its brief and drops when it starts", () => {
  const queue = tellFinishedRun(finishedRun(), "NBF-1", REASON);
  const entry = present(find(queue, "NBF-1"), "the queue entry of NBF-1");
  assert.deepEqual([entry.phase, entry.ciTold, entry.ciHold], ["finished", REASON, undefined]);
  assert.equal(waitNote(entry, queue.entries), null, "the card has no wait to show for a run that waits for nothing");
  const round = reviewRound(entry, entry.outcome && "prs" in entry.outcome ? entry.outcome.prs : [], 100);
  assert.deepEqual([round.ciTold, round.ciHold, round.ciSince], [REASON, undefined, 5], "a round carries what the run was told, and when its CI count began");
  assert.deepEqual(nextStarts({ ...queue, entries: [round] }, { load: 1, cores: 14 }).length, 1, "and is not held back for it");
  const started = markStarting({ ...queue, entries: [round] }, "NBF-1", { now: 200 });
  assert.equal(present(find(started, "NBF-1"), "the started queue entry of NBF-1").ciTold, undefined);
  assert.deepEqual(logOf(started, "NBF-1").filter(({ kind }) => kind === "round"), [], "the round is logged by whatever started it, not as a hold");
  assert.equal(tellFinishedRun(running(), "NBF-1", REASON).entries[0].ciTold, undefined, "a live run is stopped, not told");
});

test("A11-261: a run that started before the board recorded its first start keeps its latest start as the count's beginning when it is held", () => {
  const live = running();
  const legacy = { ...live, entries: live.entries.map(({ ciSince: _since, ...entry }) => entry) };
  const requeuedQueueEntry = present(find(requeueForCiHold(legacy, "NBF-1", { reason: REASON, now: 100, session: "s1" }), "NBF-1"), "the requeued queue entry of NBF-1");
  assert.equal(requeuedQueueEntry.ciSince, 5);
});

test("A11-261: ageing a queue with no hold changes nothing", () => {
  const queue = running();
  assert.equal(ageHolds(queue), queue);
});
