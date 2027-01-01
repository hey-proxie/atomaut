/**
 * What a finished run keeps of its ticket, its pull requests and the agent that worked it, and what approving its open pull requests queues.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { emptyQueue } from "../queue-store/queue.ts";
import { retry } from "./person-actions/queue-retry.ts";
import { clearEdit, clearMove, enqueue, type Outcome, recordMove } from "./queue-entries-and-outcomes.ts";
import { choice, endedWith, entryOfA, keys, pr, queuedA, ticket } from "./queue-fixture.ts";
import { approve, completableRuns, finish, markResumed, markRunning, markStarting, park, recordRetargets, recordTrackerStates, recordVerdictNotPosted, unsettledKeys } from "./queue-transitions.ts";
import { moveOutcomeHeads, recordOutcomeBlocks, recordOutcomeHeads, recordPullHeads } from "./review/queue-pull-heads.ts";
import { logOf } from "./run-log.ts";

test("A11-153: the board completes the ticket of a merged run whatever kind its outcome was, except one declared partial or already closed by the board", () => {
  const merged = (fields: Record<string, unknown>) => ({ review: [pr], pullStates: { [pr.url]: "merged" as const }, trackerState: "started", ...fields });
  const withOutcome = (outcome: Outcome, fields: Record<string, unknown> = {}) => {
    const enqueued = enqueue(emptyQueue(3), [ticket("A")], { choice, now: 1 });
    const starting = markStarting(enqueued, "A", { now: 2 });
    const queue = markRunning(starting, "A", { workspace: "w1", pane: "w1:p1" });
    const ended = finish(queue, "A", { outcome, now: 3 });
    return { ...ended, entries: ended.entries.map((entry) => ({ ...entry, ...merged(fields) })) };
  };
  for (const outcome of [{ kind: "needs-human" as const, reason: "q" }, { kind: "crashed" as const, reason: "x" }, { kind: "stopped" as const }]) {
    assert.deepEqual(completableRuns(withOutcome(outcome)).map((entry) => entry.ticket.key), ["A"], `${outcome.kind}: its merged pull request completes the ticket`);
  }
  assert.deepEqual(completableRuns(withOutcome({ kind: "needs-human", reason: "q" }, { partial: "the settings page" })), [], "a partial run's ticket is left open");
  assert.deepEqual(completableRuns(withOutcome({ kind: "needs-human", reason: "q" }, { closedByBoard: true })), [], "once closed by the board it is not closed again");
  assert.deepEqual(completableRuns(withOutcome({ kind: "needs-human", reason: "q" }, { pullStates: { [pr.url]: "open" } })), [], "an open pull request completes nothing");
  assert.deepEqual(completableRuns(withOutcome({ kind: "needs-human", reason: "q" }, { trackerState: "completed" })), [], "a ticket the tracker finished is left alone");
  assert.deepEqual(unsettledKeys(withOutcome({ kind: "needs-human", reason: "q" })), [], "a merged needs-human run is settled, so the tracker is not asked about it again");
});

test("A11-153: a run's outcome heads are kept on top of each other, its current heads replace each other, and agent-org's own push moves only the heads it pushed over", () => {
  const second = { repo: "app", url: "https://github.com/x/app/pull/2" };
  const queue = endedWith({ kind: "needs-human", reason: "q" }, { review: [pr, second] });
  const recorded = recordOutcomeHeads(recordOutcomeHeads(queue, "A", { [pr.url]: "h1" }), "A", { [second.url]: "k1" });
  assert.deepEqual(recorded.entries[0].outcomeHeads, { [pr.url]: "h1", [second.url]: "k1" });
  const read = recordPullHeads(recordPullHeads(recorded, "A", { heads: { [pr.url]: { head: "h1", approved: false } } }), "A", { heads: { [pr.url]: { head: "h2", approved: true } } });
  assert.deepEqual(read.entries[0].pullHeads, { [pr.url]: { head: "h2", approved: true } });
  assert.deepEqual(moveOutcomeHeads(recorded, "A", { from: "h1", to: "h3" }).entries[0].outcomeHeads, { [pr.url]: "h3", [second.url]: "k1" });
  assert.deepEqual(moveOutcomeHeads(queue, "A", { from: "h1", to: "h3" }), queue, "a run with none recorded is left as it is");
  const enqueued = enqueue(emptyQueue(1), [ticket("B")], { choice, now: 1 });
  const starting = markStarting(enqueued, "B", { now: 2 });
  const running = markRunning(starting, "B", { workspace: "w1", pane: "w1:p1" });
  assert.deepEqual(recordOutcomeHeads(running, "B", { [pr.url]: "h1" }), running, "only a finished run records them");
});

test("A11-153: markResumed and a new end drop a run's heads, since the round that follows records its own", () => {
  const enqueued = enqueue(emptyQueue(1), [ticket("A")], { choice, now: 1 });
  const starting = markStarting(enqueued, "A", { now: 2 });
  const running = markRunning(starting, "A", { workspace: "w1", pane: "w1:p1" });
  const parked = park(running, "A", { outcome: { kind: "needs-human", reason: "q" }, now: 5 });
  const withHeads = recordPullHeads(recordOutcomeHeads(parked, "A", { [pr.url]: "h1" }), "A", { heads: { [pr.url]: { head: "h2", approved: false } } });
  assert.deepEqual([withHeads.entries[0].outcomeHeads, withHeads.entries[0].pullHeads !== undefined], [{ [pr.url]: "h1" }, true]);
  const [resumed] = markResumed(withHeads, "A").entries;
  assert.deepEqual([resumed.outcomeHeads, resumed.pullHeads], [undefined, undefined]);
  const [ended] = finish(withHeads, "A", { outcome: { kind: "needs-human", reason: "again" }, now: 9 }).entries;
  assert.deepEqual([ended.outcomeHeads, ended.pullHeads], [undefined, undefined]);
});

test("A11-258: the pull requests a needs-human run ended with changes requested are recorded for a finished run only, none records nothing, and a resume or a new end drops them", () => {
  const queue = endedWith({ kind: "needs-human", reason: "q" });
  assert.deepEqual(recordOutcomeBlocks(queue, "A", { [pr.url]: "h1" }).entries[0].outcomeBlocks, { [pr.url]: "h1" });
  assert.deepEqual(recordOutcomeBlocks(queue, "A", {}), queue, "a run that stopped on something else carries no record");
  const enqueued = enqueue(emptyQueue(1), [ticket("B")], { choice, now: 1 });
  const starting = markStarting(enqueued, "B", { now: 2 });
  const running = markRunning(starting, "B", { workspace: "w1", pane: "w1:p1" });
  assert.deepEqual(recordOutcomeBlocks(running, "B", { [pr.url]: "h1" }), running, "only a finished run records them");
  const enqueuedBlocked = enqueue(emptyQueue(1), [ticket("A")], { choice, now: 1 });
  const startingBlocked = markStarting(enqueuedBlocked, "A", { now: 2 });
  const blocked = recordOutcomeBlocks(park(markRunning(startingBlocked, "A", { workspace: "w1", pane: "w1:p1" }), "A", { outcome: { kind: "needs-human", reason: "q" }, now: 5 }), "A", { [pr.url]: "h1" });
  assert.deepEqual(markResumed(blocked, "A").entries[0].outcomeBlocks, undefined, "a resumed run records its own at its next end");
  assert.deepEqual(finish(blocked, "A", { outcome: { kind: "needs-human", reason: "again" }, now: 9 }).entries[0].outcomeBlocks, undefined, "and so does a new end");
});

test("a run that ends records the Claude session its worker used, so a review run can resume it", () => {
  const [first] = endedWith({ kind: "draft-pr", prs: [pr] }).entries;
  assert.equal(first.session, "s1");
  assert.deepEqual(first.tokens, { input: 1, output: 2 });
});

test("approve queues a run's open pull requests again, at the end, as a review run that keeps the worker's session and nothing of the run", () => {
  const queue = approve(endedWith({ kind: "draft-pr", prs: [pr] }, { pullStates: { [pr.url]: "open" } }), "A", 9);
  const entryA = queue.entries.find((entry) => entry.ticket.key === "A");
  assert.deepEqual(keys(queue), ["B", "A"]);
  assert.deepEqual(entryA, { ticket: ticket("A"), repos: [], model: "opus", effort: "high", session: "s1", review: [pr], phase: "queued", queuedAt: 9, ciSince: 2 });
  const ready = endedWith({ kind: "reviewed", prs: [pr] });
  assert.deepEqual(approve(ready, "A", 9), ready, "pull requests ready already are not approved again: Respond to review is theirs");
});

test("approve reviews only the pull requests still open, and leaves a run with none open alone", () => {
  const merged = { repo: "lib", url: "https://github.com/x/lib/pull/2" };
  const queue = endedWith({ kind: "draft-pr", prs: [pr, merged] }, { pullStates: { [pr.url]: "open", [merged.url]: "merged" } });
  assert.deepEqual(approve(queue, "A", 9).entries.find((entry) => entry.ticket.key === "A")?.review, [pr]);
  const none = endedWith({ kind: "draft-pr", prs: [] });
  assert.deepEqual(approve(none, "A", 9), none, "a draft outcome naming no pull request has nothing to review");
});

test("a retried run that is not a review run starts a fresh worker, and an ended run never keeps an earlier worker's session", () => {
  const handed = endedWith({ kind: "needs-human", reason: "?" });
  const retried = retry(handed, "A", { now: 4 });
  assert.equal(retried.entries.find((entry) => entry.ticket.key === "A")?.session, undefined);
  const rerun = finish(markRunning(markStarting(handed, "A", { now: 5 }), "A", { workspace: "w2", pane: "w2:p1" }), "A", { outcome: { kind: "draft-pr", prs: [pr] }, now: 6 });
  assert.equal(rerun.entries.find((entry) => entry.ticket.key === "A")?.session, undefined, "herdr never named run 2's session, and run 1's is not its");
});

test("approve leaves alone a run that is not an open result: live, handed back, parked, or settled", () => {
  const draft = endedWith({ kind: "draft-pr", prs: [pr] });
  const enqueued = enqueue(emptyQueue(3), [ticket("A")], { choice, now: 1 });
  const starting = markStarting(enqueued, "A", { now: 2 });
  const live = markRunning(starting, "A", { workspace: "w1", pane: "w1:p1" });
  const parked = park(live, "A", { outcome: { kind: "needs-human", reason: "?" }, now: 3 });
  for (const [why, queue] of [
    ["live", live], ["handed back", endedWith({ kind: "needs-human", reason: "?" })], ["parked", parked],
    ["merged", { ...draft, entries: draft.entries.map((entry) => ({ ...entry, pullStates: { [pr.url]: "merged" as const } })) }],
    ["completed in the tracker", recordTrackerStates(draft, new Map([["A", "completed"]]))],
  ] as const) assert.deepEqual(approve(queue, "A", 9), queue, why);
});

test("a review run that failed is retried as a review run, and a reviewed one is a result, not retried", () => {
  const review = approve(endedWith({ kind: "draft-pr", prs: [pr] }), "A", 9);
  const crashed = finish(markRunning(markStarting(review, "A", { now: 10 }), "A", { workspace: "w2", pane: "w2:p1" }), "A", { outcome: { kind: "crashed", reason: "x" }, now: 11 });
  const retried = retry(crashed, "A", { now: 12 }).entries.find((entry) => entry.ticket.key === "A");
  assert.deepEqual([retried?.phase, retried?.review, retried?.session], ["queued", [pr], "s1"]);
  const reviewed = endedWith({ kind: "reviewed", prs: [pr] });
  assert.deepEqual(retry(reviewed, "A", { now: 12 }), reviewed);
});

test("HEY-636: a retry the board made says so in the run's log, and a person's does not, in a round of the daily cycle too", () => {
  const handed = endedWith({ kind: "needs-human", reason: "?" });
  const cycled = { ...handed, entries: handed.entries.map((entry) => (entry.ticket.key === "A" ? { ...entry, cycleRound: { before: entry } } : entry)) } as typeof handed;
  for (const queue of [handed, cycled]) {
    const requeuedBy = (by?: "board") => {
      const event = logOf(retry(queue, "A", { now: 4, by }), "A").at(-1);
      return event?.kind === "requeued" ? event.by : "not requeued";
    };
    assert.deepEqual([requeuedBy("board"), requeuedBy()], ["board", undefined]);
  }
});

test("a move the board made is recorded on its run once, the first one kept, and a retry carries it over", () => {
  const enqueued = enqueue(emptyQueue(3), [ticket("A")], { choice, now: 1 });
  const starting = markStarting(enqueued, "A", { now: 2 });
  const started = markRunning(starting, "A", { workspace: "w1", pane: "w1:p1" });
  const moved = { from: "Todo", to: "In Progress" };
  const recorded = recordMove(started, "A", moved);
  assert.deepEqual(recorded.entries[0].movedFrom, moved);
  assert.deepEqual(recordMove(recorded, "A", { from: "Done", to: "In Progress" }).entries[0].movedFrom, moved, "a second move does not replace the record");
  assert.deepEqual(recordMove(started, "B", moved), started, "a run that is not on the queue records nothing");
  const crashed = finish(recorded, "A", { outcome: { kind: "crashed", reason: "x" }, now: 4 });
  assert.deepEqual(retry(crashed, "A", { now: 5 }).entries[0].movedFrom, moved, "a retried run finds its ticket started, so the record is all there is");
});

test("A11-91: clearing a proposed edit drops it and leaves the outcome as the worker wrote it; a run with no proposal is left as it is", () => {
  const edit = { title: "Right title", why: "the title is wrong", base: { title: "Wrong title", description: "text" } };
  const proposed = endedWith({ kind: "checked", reason: "r", edit });
  assert.deepEqual(clearEdit(proposed, "A").entries[0].outcome, { kind: "checked", reason: "r" });
  assert.equal(clearEdit(proposed, "A").entries[0].phase, "finished");
  const plain = endedWith({ kind: "done", reason: "r", evidence: ["e"] });
  assert.deepEqual(clearEdit(plain, "A"), plain, "nothing to clear: the queue is as it was");
  assert.equal(clearEdit(endedWith({ kind: "draft-pr", prs: [] }), "A").entries[0].outcome?.kind, "draft-pr");
});

test("clearing a move drops the record and leaves the run as it was", () => {
  const ended = endedWith({ kind: "checked", reason: "r" });
  const cleared = clearMove(recordMove(ended, "A", { from: "Todo", to: "In Progress" }), "A");
  assert.equal(cleared.entries[0].movedFrom, undefined);
  assert.deepEqual([cleared.entries[0].phase, cleared.entries[0].outcome], ["finished", { kind: "checked", reason: "r" }]);
});

test("a ready pull request run is not approved: approve changes nothing, since only a draft waits for an Approve", () => {
  const pr = { repo: "nbl-ui-netbox", url: "https://github.com/x/nbl-ui-netbox/pull/1" };
  const ready = endedWith({ kind: "ready-pr", prs: [pr] }, { pullStates: { [pr.url]: "open" } });
  assert.equal(approve(ready, "A", 9), ready, "the same queue back");
  assert.equal(ready.entries.find((entry) => entry.ticket.key === "A")?.outcome?.kind, "ready-pr");
});

test("a verdict that is not on a finished run's pull request is recorded on the run, and cleared once a review is on it", () => {
  const pr = { repo: "nbl-ui-netbox", url: "https://github.com/x/nbl-ui-netbox/pull/1" };
  const finished = endedWith({ kind: "draft-pr", prs: [pr] });
  const said = recordVerdictNotPosted(finished, "A", { reason: "verdict not posted: the reviewer ended without writing a verdict file" });
  assert.equal(entryOfA(said).verdictNotPosted, "verdict not posted: the reviewer ended without writing a verdict file");
  const cleared = recordVerdictNotPosted(said, "A", { reason: undefined });
  assert.equal("verdictNotPosted" in entryOfA(cleared), false, "cleared: the key is gone, not left undefined");
  assert.deepEqual(entryOfA(cleared), entryOfA(finished), "and the run is otherwise as it was");
  const queued = queuedA();
  assert.equal("verdictNotPosted" in recordVerdictNotPosted(queued, "A", { reason: "x" }).entries[0], false, "a queued run has no pull request to say of");
});

test("A11-106: what a finished run's stacked pull requests need said of their bases is recorded on the run, and cleared once none needs it", () => {
  const pr = { repo: "agent-org", url: "https://github.com/a11ign/agent-org/pull/1749" };
  const finished = endedWith({ kind: "draft-pr", prs: [pr] });
  const note = { [pr.url]: "Needs retarget: x still targets nbf-1-fit, whose branch is gone: retarget it by hand" };
  const said = recordRetargets(finished, "A", note);
  assert.deepEqual(entryOfA(said).retargets, note);
  const cleared = recordRetargets(said, "A", undefined);
  assert.equal("retargets" in entryOfA(cleared), false, "cleared: the key is gone, not left undefined");
  assert.deepEqual(entryOfA(cleared), entryOfA(finished), "and the run is otherwise as it was");
  assert.equal("retargets" in recordRetargets(queuedA(), "A", note).entries[0], false, "a queued run has no pull request to say of");
});
