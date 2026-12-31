/**
 * The pool writes no outcome record for a run whose agent left no transcript, so the run's tokens are unknown.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { batchWithQuestions } from "../pool/fixtures/plan-and-ci-fixture/batch-with-questions.test.support.ts";
import { endedOn } from "../pool/fixtures/run-setup-fixture.test.support.ts";
import { BATCH } from "../pool/fixtures/run-setup-fixture/planner-settings.test.support.ts";
import { draftOfNbf1 } from "../pool/fixtures/tracker-and-writer-fixture.test.support.ts";
import { herdrName } from "../pool/pool.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { retry } from "../queue/person-actions/queue-retry.ts";
import { talk, talkFailed } from "../queue/person-actions/talk.ts";
import { dismiss, enqueue, type Outcome, type Queue, remove } from "../queue/queue-entries-and-outcomes.ts";
import { requeueForUpdate } from "../queue/queue-pins.ts";
import { adoptCrashed } from "../queue/queue-readopt.ts";
import { checkRound, feedbackRound, finish, markResumed, markRunning, markStarting, MAX_FEEDBACK_ROUNDS, observe, park, publishDone, recordPullStates, respond } from "../queue/queue-transitions.ts";
import { batchPlanDone, planDone } from "../queue/queue-transitions/plan-done.ts";
import { recordPullHeads, recordStaleBlock } from "../queue/review/queue-pull-heads.ts";
import { GONE_LOGS_MAX, leftToAPersonBy, logEvent, logOf, markQueuedBy, RUN_LOG_MAX, shortReason } from "../queue/run-log.ts";
import type { RunEvent } from "../queue/run-log.types.ts";
import { queueNextStep } from "../queue/steps/queue-next-step.ts";
import { replan } from "../queue/ticket-reads/queue-ticket-text.ts";
import { emptyQueue, loadQueue, saveQueue } from "../queue-store/queue.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { OUTCOME_FILE } from "../worker-files/worker-files.ts";

const ticket = (key: string) => ({ key, title: key, description: "", url: `https://linear.app/x/${key}`, branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "NBF", project: null, priority: 0 }) as Ticket;
const choice = { model: "opus", effort: "high" };
const worker = { instance: "agents", host: "agents-host" };
const PRS = [{ repo: "a11ign/agent-org", url: "https://github.com/a11ign/agent-org/pull/1" }, { repo: "a11ign/agent-org", url: "https://github.com/a11ign/agent-org/pull/2" }];
const [FIRST, SECOND] = [PRS[0].url, PRS[1].url];
const ready: Outcome = { kind: "ready-pr", prs: PRS };

const kinds = (queue: Queue, key = "A"): string[] => logOf(queue, key).map((event) => event.kind);

/**
 * The log of `key` without its times, for deepEqual.
 * @param queue the queue whose run logs are read
 * @param key the ticket whose log is read, A unless given
 */
const bodies = (queue: Queue, key = "A") => logOf(queue, key).map(({ at: _at, ...body }) => body);

/** Ticket A queued at 1 on a queue of two slots, started at 2 with the worker, and finished at 3 on `outcome`. */
function finishedA(outcome: Outcome = ready): Queue {
  const queued = enqueue(emptyQueue(2), [ticket("A")], { choice, now: 1 });
  return finish(markRunning(markStarting(queued, "A", { now: 2, worker }), "A", { workspace: "w1", pane: "w1:p1" }), "A", { outcome, now: 3 });
}

test("a ticket's life is logged as it happens: each event once, in order, with its time", () => {
  let queue = enqueue(emptyQueue(2), [ticket("A")], { choice, now: 1, planFirst: { keys: new Set(["A"]), choice: { model: "opus", effort: "max" } } });
  queue = markStarting(queue, "A", { now: 2, worker });
  queue = planDone(markRunning(queue, "A", { workspace: "w1", pane: "w1:p1" }), "A", { now: 3 });
  queue = markStarting(queue, "A", { now: 4, worker });
  queue = finish(markRunning(queue, "A", { workspace: "w2", pane: "w2:p1" }), "A", { outcome: ready, now: 5 });
  queue = recordPullHeads(queue, "A", { heads: { [FIRST]: { head: "h1", approved: false, review: "changes-requested" } }, now: 6 });
  queue = feedbackRound(recordPullStates(queue, new Map([["A", { [FIRST]: "open" }]]), 6), "A", { feedback: "the title is wrong\nand the body", now: 7 });
  queue = finish(markRunning(markStarting(queue, "A", { now: 8, worker }), "A", { workspace: "w3", pane: "w3:p1" }), "A", { outcome: { kind: "reviewed", prs: PRS }, now: 9 });
  queue = recordPullStates(queue, new Map([["A", { [FIRST]: "merged", [SECOND]: "open" }]]), 10);
  queue = dismiss(queue, "A", 11);
  assert.equal(queue.entries.length, 0, "the entry is gone, and its log is not");
  assert.deepEqual(logOf(queue, "A"), [
    { at: 1, kind: "queued", model: "opus", effort: "high", planFirst: true },
    { at: 2, kind: "started", model: "opus", effort: "max", instance: "agents" },
    { at: 3, kind: "planned", link: "https://linear.app/x/A" },
    { at: 4, kind: "started", model: "opus", effort: "high", instance: "agents" },
    { at: 5, kind: "pr-opened", url: FIRST },
    { at: 5, kind: "pr-opened", url: SECOND },
    { at: 5, kind: "finished", outcome: "ready-pr" },
    { at: 6, kind: "verdict", url: FIRST, head: "h1", review: "changes-requested" },
    { at: 7, kind: "round", cause: "feedback", reason: "the title is wrong" },
    { at: 8, kind: "started", model: "opus", effort: "high", instance: "agents" },
    { at: 9, kind: "finished", outcome: "reviewed" },
    { at: 10, kind: "merged", url: FIRST },
    { at: 11, kind: "dismissed" },
  ] satisfies RunEvent[]);
});

test("a watch that reads the same heads and states again adds no event", () => {
  const heads = { [FIRST]: { head: "h1", approved: true, review: "approved" as const }, [SECOND]: { head: "h2", approved: false, review: "none" as const } };
  const states = new Map([["A", { [FIRST]: "merged" as const, [SECOND]: "open" as const }]]);
  const once = recordPullStates(recordPullHeads(finishedA(), "A", { heads, now: 4 }), states, 4);
  const again = recordPullStates(recordPullHeads(once, "A", { heads, now: 5 }), states, 5);
  assert.deepEqual(logOf(again, "A"), logOf(once, "A"));
  assert.deepEqual(bodies(once).slice(-2), [{ kind: "verdict", url: FIRST, head: "h1", review: "approved" }, { kind: "merged", url: FIRST }], "a review of none is no verdict");
  const moved = recordPullHeads(again, "A", { heads: { [FIRST]: { head: "h3", approved: true, review: "approved" } }, now: 6 });
  assert.deepEqual(bodies(moved).at(-1), { kind: "verdict", url: FIRST, head: "h3", review: "approved" }, "the same review at a new head is a new verdict");
});

test("a pull request already merged in the record when the log began is not logged as merging now", () => {
  const stored = { ...finishedA(), runLog: undefined };
  const merged = { ...stored, entries: stored.entries.map((entry) => ({ ...entry, pullStates: { [FIRST]: "merged" } })) } as Queue;
  const next = recordPullStates(merged, new Map([["A", { [FIRST]: "merged" }]]), 9);
  assert.equal(next.runLog, undefined);
});

test("a log keeps its last 200 events, and the logs of the 50 tickets that ended most recently", () => {
  let queue: Queue = emptyQueue(1);
  for (let at = 0; at < RUN_LOG_MAX + 5; at += 1) queue = logEvent(queue, "A", { at, body: { kind: "merged", url: `u${at}` } });
  assert.equal(logOf(queue, "A").length, RUN_LOG_MAX);
  assert.deepEqual([logOf(queue, "A")[0].at, logOf(queue, "A").at(-1)?.at], [5, RUN_LOG_MAX + 4]);
  let ended: Queue = emptyQueue(1);
  for (let n = 0; n < GONE_LOGS_MAX + 1; n += 1) ended = remove(enqueue(ended, [ticket(`T${n}`)], { choice, now: n * 10 }), `T${n}`, n * 10 + 1);
  const left = Object.keys(ended.runLog ?? {});
  assert.equal(left.length, GONE_LOGS_MAX);
  assert.ok(!left.includes("T0") && left.includes("T1") && left.includes(`T${GONE_LOGS_MAX}`), "the oldest ended ticket's log is the one dropped");
});

test("a ticket still on the queue keeps its log, however many tickets have ended", () => {
  let queue = enqueue(emptyQueue(1), [ticket("KEEP")], { choice, now: 0 });
  for (let n = 0; n < GONE_LOGS_MAX + 2; n += 1) queue = remove(enqueue(queue, [ticket(`T${n}`)], { choice, now: n + 1 }), `T${n}`, n + 1);
  assert.deepEqual(kinds(queue, "KEEP"), ["queued"]);
});

test("the log is saved with the queue and read back unchanged", () => {
  const queue = dismiss(finishedA(), "A", 4);
  const path = join(temporaryDirectory("run-log-"), "queue.json");
  saveQueue(path, queue);
  assert.deepEqual(loadQueue(path, 2).runLog, queue.runLog);
  assert.ok(logOf(loadQueue(path, 2), "A").length >= 4);
});

test("a transition given no time logs nothing, so a caller without a clock keeps its old signature", () => {
  const queue = remove(enqueue(emptyQueue(1), [ticket("A")], { choice, now: 1 }), "A");
  assert.equal(queue.entries.length, 0);
  assert.deepEqual(kinds(queue), ["queued"], "only enqueue, which is given its time, logged: no removed");
  const dismissed = dismiss(finishedA(), "A");
  assert.deepEqual(kinds(dismissed), ["queued", "started", "pr-opened", "pr-opened", "finished"], "no dismissed");
});

test("a log survives every way the board rebuilds a run, and a ticket queued again continues it", () => {
  const crashed = finishedA({ kind: "crashed", reason: "herdr went away" });
  const retried = retry(crashed, "A", { now: 10 });
  assert.deepEqual(kinds(retried), ["queued", "started", "finished", "requeued"]);
  assert.deepEqual(bodies(retried).slice(2), [{ kind: "finished", outcome: "crashed", reason: "herdr went away" }, { kind: "requeued", why: "retry" }]);
  const queued = enqueue(emptyQueue(1), [ticket("A")], { choice, now: 1 });
  const live = markRunning(markStarting(queued, "A", { now: 2, worker }), "A", { workspace: "w1", pane: "w1:p1" });
  assert.deepEqual(bodies(requeueForUpdate(live, "A", { target: "v2", now: 5 })).at(-1), { kind: "requeued", why: "update" });
  const planned = replan(enqueue(emptyQueue(1), [ticket("A")], { choice, now: 1 }), "A", { plan: { model: "opus", effort: "max" }, previous: [], change: undefined, now: 6 });
  assert.deepEqual(bodies(planned).at(-1), { kind: "requeued", why: "replan" });
  const partial = finishedA({ kind: "ready-pr", prs: PRS, partial: "step 1 of 2: more" });
  assert.deepEqual(bodies(queueNextStep(partial, "A", { step: { step: 1, of: 2, prs: [FIRST] }, now: 7 })).at(-1), { kind: "requeued", why: "next-step" });
  const after = dismiss(finishedA(), "A", 5);
  const queuedAgain = enqueue(after, [ticket("A")], { choice, now: 8 });
  assert.deepEqual(kinds(retry(queuedAgain, "A", { now: 9 })), kinds(queuedAgain), "retrying a queued entry changes nothing");
  assert.deepEqual(kinds(queuedAgain).slice(-2), ["dismissed", "queued"], "queued again reads after its earlier dismissal");
});

test("a pull request the log has seen opened is not logged again when a later round names it", () => {
  const retried = retry(finishedA(), "A", { now: 4 });
  const running = markRunning(markStarting(retried, "A", { now: 5, worker }), "A", { workspace: "w", pane: "w:p" });
  const queue = finish(running, "A", { outcome: { kind: "reviewed", prs: PRS }, now: 6 });
  assert.equal(logOf(queue, "A").filter((event) => event.kind === "pr-opened").length, 2);
  const again = finish(queue, "A", { outcome: { kind: "reviewed", prs: PRS }, now: 7 });
  assert.equal(logOf(again, "A").length, logOf(queue, "A").length, "finishing a run on the outcome it has already finished on is one ending");
});

test("a run that needs a person logs it once, and its answer when the person gives it", () => {
  const queued = enqueue(emptyQueue(1), [ticket("A")], { choice, now: 1 });
  let queue = markRunning(markStarting(queued, "A", { now: 2, worker }), "A", { workspace: "w1", pane: "w1:p1" });
  queue = observe(queue, "A", { status: "blocked", prompt: "Allow this command?", now: 3 });
  queue = observe(queue, "A", { status: "blocked", prompt: "Allow this command?", now: 4 });
  assert.deepEqual(bodies(queue).slice(-1), [{ kind: "needs-you", reason: "Off the escalation list: Allow this command?" }]);
  queue = observe(queue, "A", { status: "working", prompt: undefined, now: 5 });
  queue = observe(queue, "A", { status: "working", prompt: undefined, now: 6 });
  assert.deepEqual(bodies(queue).slice(-1), [{ kind: "answered", by: "terminal" }]);
  assert.deepEqual(kinds(queue), ["queued", "started", "needs-you", "answered"]);

  const asked = finishedA({ kind: "needs-human", reason: "which of the two?\nsecond line" });
  assert.deepEqual(bodies(asked).slice(-2), [{ kind: "finished", outcome: "needs-human", reason: "which of the two?" }, { kind: "needs-you", reason: "Off the escalation list: which of the two?" }]);
  const withPull = finishedA({ kind: "needs-human", reason: "which?" });
  const answered = respond({ ...withPull, entries: withPull.entries.map((entry) => ({ ...entry, review: PRS })) }, "A", { now: 8 });
  assert.deepEqual(bodies(answered).slice(-2), [{ kind: "answered", by: "respond" }, { kind: "round", cause: "asked", reason: null }]);
});

test("a start that is put back on the queue before its agent opens is not logged as a start, and a run that opens is, at the time it began", () => {
  const queued = enqueue(emptyQueue(1), [ticket("A")], { choice, now: 1 });
  const abandoned = planDone(markStarting(queued, "A", { now: 2, worker }), "A", { unattended: false, now: 3 });
  assert.deepEqual(kinds(abandoned), ["queued", "planned"], "its plan had reached the ticket, so the run went back on the queue");
  const refused = finish(markStarting(queued, "A", { now: 2, worker }), "A", { outcome: { kind: "needs-human", reason: "a decision is open" }, now: 3 });
  assert.deepEqual(kinds(refused), ["queued", "finished", "needs-you"], "an open decision refuses the start before an agent opens");
  const opened = markRunning(markStarting(queued, "A", { now: 2, worker }), "A", { workspace: "w1", pane: "w1:p1" });
  assert.deepEqual(logOf(opened, "A").at(-1), { at: 2, kind: "started", model: "opus", effort: "high", instance: "agents" });
  assert.equal(logOf(markRunning(opened, "A", { workspace: "w1", pane: "w1:p1" }), "A").length, 2, "a run that is running already is not started again");
});

test("a watch of a run that is no longer on the queue logs nothing for it", () => {
  const gone = observe(emptyQueue(1), "NBL-1", { status: "blocked", prompt: "Allow?", now: 5 });
  assert.equal(gone.runLog, undefined);
});

test("the board's hand-back at its cap of rounds (of a run it does not watch, here one parked on a question, since A11-495) logs that a person is needed, and a stale-block note does too, once", () => {
  const asking = finishedA({ kind: "needs-human", reason: "which?" });
  const parked: Queue = { ...asking, entries: asking.entries.map((entry) => ({ ...entry, rounds: MAX_FEEDBACK_ROUNDS, review: PRS, pullStates: { [PRS[0].url]: "open" as const } })) };
  const needsYou = (queue: Queue): number => kinds(queue).filter((kind) => kind === "needs-you").length;
  const handed = checkRound(parked, "A", { feedback: "still red", now: 9, heads: {} });
  assert.deepEqual([kinds(handed).slice(-1), needsYou(handed)], [["needs-you"], needsYou(parked) + 1]);
  assert.equal(needsYou(checkRound(handed, "A", { feedback: "still red", now: 10, heads: {} })), needsYou(handed), "the same words again is no new event");
  const noted = recordStaleBlock(finishedA(), "A", { note: "changes requested at h1 for 90 minutes with no push", now: 9 });
  assert.deepEqual(bodies(noted).slice(-1), [{ kind: "needs-you", reason: "Off the escalation list: changes requested at h1 for 90 minutes with no push" }]);
  assert.equal(logOf(recordStaleBlock(noted, "A", { note: "changes requested at h1 for 90 minutes with no push", now: 10 }), "A").length, logOf(noted, "A").length);
});

test("A11-343, A11-495: at its cap a watched run goes to the cap round's deciding agent: a planner round is logged and no person is needed; a run the board does not watch still hands back", () => {
  const capped = (outcome?: Outcome): Queue => {
    const queue = finishedA(outcome);
    return { ...queue, entries: queue.entries.map((entry) => ({ ...entry, rounds: MAX_FEEDBACK_ROUNDS })) };
  };
  const routed = feedbackRound(capped(), "A", { feedback: "still red", now: 9 });
  assert.deepEqual(bodies(routed).slice(-1), [{ kind: "round", cause: "cap-planner", reason: "still red" }]);
  assert.equal(kinds(routed).includes("needs-you"), false);
  const round = routed.entries.find((entry) => entry.ticket.key === "A");
  assert.deepEqual([round?.phase, round?.rounds, round?.handedBack, round?.capRound], ["queued", MAX_FEEDBACK_ROUNDS, undefined, { latest: "still red" }]);
  const asking = capped({ kind: "needs-human", reason: "which?" });
  const open = { ...asking, entries: asking.entries.map((entry) => ({ ...entry, review: PRS, pullStates: { [PRS[0].url]: "open" as const } })) };
  const parked = checkRound(open, "A", { feedback: "test failed", now: 9, heads: {} });
  assert.match(parked.entries.find((entry) => entry.ticket.key === "A")?.handedBack ?? "", /keep getting feedback/, "a run parked on a question is not routed to the planner: it already asks a person");
  const uncounted = feedbackRound(capped(), "A", { feedback: "capture is red", now: 9, heads: undefined, options: { uncounted: true } });
  assert.deepEqual([uncounted.entries.find((entry) => entry.ticket.key === "A")?.rounds, uncounted.entries.find((entry) => entry.ticket.key === "A")?.capRound], [MAX_FEEDBACK_ROUNDS, undefined], "an uncounted round is the worker's, and counts nothing");
});

test("a talk session and a publish are logged, and a talk session taken off the queue is not a removed run", () => {
  const talking = talk(finishedA({ kind: "needs-human", reason: "which?" }), "A", 6);
  assert.deepEqual(bodies(talking).slice(-1), [{ kind: "round", cause: "talk", reason: null }]);
  assert.deepEqual(bodies(remove(talking, "A", 7)).slice(kinds(talking).length), [{ kind: "talk-dropped", step: "removed" }], "the finished run it replaced is back, and nothing was removed");
  const publishing: Queue = { ...finishedA({ kind: "reviewed", prs: PRS }), publish: { id: "p1", keys: ["A"], prs: PRS, phase: "running", queuedAt: 8 } };
  const published = publishDone(publishing, ["https://slack/1"], 9);
  assert.deepEqual(bodies(published).slice(-1), [{ kind: "published", link: "https://slack/1" }]);
});

test("a ticket planned in a batch is logged as planned, with the ticket's address", () => {
  const queue = batchPlanDone(enqueue(emptyQueue(1), [ticket("A")], { choice, now: 1 }), "A", { repo: "a11ign/agent-org", waitMerged: [], now: 5 });
  assert.deepEqual(bodies(queue).at(-1), { kind: "planned", link: "https://linear.app/x/A" });
});

test("a reason is the first line of what was said, cut to a short line", () => {
  assert.equal(shortReason("\n  the first line  \nthe second"), "the first line");
  assert.equal(shortReason("   \n "), null);
  assert.equal(shortReason("x".repeat(500))?.length, 160);
});

/**
 * Write the run's outcome file.
 * @param made the pool fixture whose settings place the ticket's directory
 * @param key the ticket whose run the outcome is for
 * @param outcome the outcome record, written as JSON
 */
function writeOutcome(made: ReturnType<typeof poolFixture>, key: string, outcome: Record<string, unknown>): void {
  mkdirSync(ticketDirectory(made.settings, key), { recursive: true });
  writeFileSync(join(ticketDirectory(made.settings, key), OUTCOME_FILE), JSON.stringify(outcome));
}

test("the pool logs what it does to a run: queued, started on this instance, finished, and dismissed", async () => {
  const made = poolFixture({ now: () => 100 });
  await made.pool.tick();
  made.status.set("t-nbf-1", "idle");
  writeOutcome(made, "NBF-1", { kind: "checked", reason: "nothing to change" });
  await made.pool.tick();
  assert.deepEqual(bodies(made.store.get(), "NBF-1"), [
    { kind: "queued", model: "sonnet", effort: "high", planFirst: false },
    { kind: "started", model: "sonnet", effort: "high", instance: made.settings.instance },
    { kind: "outcome-unread", reason: "no transcript was found for the run's Claude session" },
    { kind: "finished", outcome: "checked", reason: "nothing to change" },
  ]);
  await made.pool.dismiss("NBF-1");
  assert.equal(made.store.get().entries.length, 0);
  assert.deepEqual(logOf(made.store.get(), "NBF-1").at(-1), { at: 100, kind: "dismissed" });
});

test("a queued run the pool removes is logged as removed", async () => {
  const made = poolFixture({ now: () => 100 });
  await made.pool.remove("NBF-1");
  assert.deepEqual(logOf(made.store.get(), "NBF-1"), [{ at: 0, kind: "queued", model: "sonnet", effort: "high", planFirst: false }, { at: 100, kind: "removed" }]);
});

/** Ticket A parked: started at 2, and ended on `needs-human` at 3 with its workspace kept. */
function parkedA(): Queue {
  const queued = enqueue(emptyQueue(2), [ticket("A")], { choice, now: 1 });
  return park(markRunning(markStarting(queued, "A", { now: 2, worker }), "A", { workspace: "w1", pane: "w1:p1" }), "A", { outcome: { kind: "needs-human", reason: "which?" }, now: 3 });
}

test("HEY-418: a parked run whose agent works again logs that it resumed, once, for each ticket of its batch", async () => {
  const made = await batchWithQuestions();
  made.status.set(herdrName(BATCH), "working");
  await made.pool.tick();
  await made.pool.tick();
  for (const key of ["NBF-3", "NBF-4"]) {
    assert.equal(kinds(made.store.get(), key).at(-1), "resumed", key);
    assert.equal(kinds(made.store.get(), key).filter((kind) => kind === "resumed").length, 1, key);
  }
  assert.equal(logOf(made.store.get(), "NBF-3").at(-1)?.at, logOf(made.store.get(), "NBF-4").at(-1)?.at, "one time for the batch, so it shares one slot");
});

test("HEY-418: a parked run found stopped with a new outcome logs that it resumed, then that it finished", async () => {
  const made = await endedOn({ kind: "needs-human", reason: "which colour?" });
  writeFileSync(join(ticketDirectory(made.settings, "NBF-1"), OUTCOME_FILE), JSON.stringify({ kind: "checked", reason: "answered" }));
  await made.pool.tick();
  const moved = kinds(made.store.get(), "NBF-1").filter((kind) => kind === "resumed" || kind === "finished");
  assert.deepEqual(moved, ["finished", "resumed", "finished"]);
});

test("HEY-418: a talk session that cannot start logs that it failed, with the first line of why", async () => {
  const made = await draftOfNbf1();
  made.pool.talk("NBF-1");
  made.fakeHerdr.refused.add("start");
  made.fakeHerdr.reasons.set("start", "no room for a pane\nand a second line");
  await made.pool.tick();
  const last = logOf(made.store.get(), "NBF-1").at(-1);
  assert.ok(last?.kind === "talk-dropped", last?.kind);
  assert.equal(last.step, "failed");
  assert.match(last.reason ?? "", /no room for a pane$/);
  assert.doesNotMatch(last.reason ?? "", /second line/);
});

test("HEY-418: a resume and a failed talk session log nothing without a time, or when nothing changes", () => {
  const parked = parkedA();
  assert.deepEqual(kinds(markResumed(parked, "A")), kinds(parked));
  assert.deepEqual(bodies(markResumed(parked, "A", 4)).at(-1), { kind: "resumed" });
  const finished = finishedA();
  assert.equal(markResumed(finished, "A", 4), finished, "not parked");
  assert.equal(talkFailed(finished, "A", { now: 4 }), finished, "not a talk session");
  const talking = talk(finishedA({ kind: "needs-human", reason: "which?" }), "A", 6);
  assert.deepEqual(kinds(talkFailed(talking, "A")), kinds(talking));
  assert.deepEqual(bodies(talkFailed(talking, "A", { now: 7 })).at(-1), { kind: "talk-dropped", step: "failed" });
});

test("HEY-418: a run that asked a person and works again is no longer left to one, and a dropped talk session leaves it left", () => {
  const parked = parkedA();
  assert.equal(leftToAPersonBy(parked, "A"), "needs-human");
  assert.equal(leftToAPersonBy(markResumed(parked, "A", 4), "A"), null);
  const talking = talk(finishedA({ kind: "needs-human", reason: "which?" }), "A", 6);
  assert.equal(leftToAPersonBy(remove(talking, "A", 7), "A"), "needs-human");
});

test("HEY-418: a run marked crashed that is found working again logs that it resumed", () => {
  const crashed = finishedA({ kind: "crashed", reason: "gone" });
  const adopted = adoptCrashed(crashed, "A", { workspace: "w2", pane: "w2:p1", now: 9 });
  assert.deepEqual(logOf(adopted, "A").at(-1), { at: 9, kind: "resumed" });
  const finished = finishedA();
  assert.equal(adoptCrashed(finished, "A", { workspace: "w2", pane: "w2:p1", now: 9 }), finished);
});

test("A11-559: markQueuedBy marks the newest queued event of each key it is given, and no other", () => {
  const first = enqueue(enqueue(emptyQueue(2), [ticket("A11-1")], { choice, now: 1 }), [ticket("A11-2")], { choice, now: 2 });
  const marked = markQueuedBy(first, ["A11-1"], { by: "board", reason: "idle-fill" });
  assert.deepEqual(logOf(marked, "A11-1"), [{ at: 1, kind: "queued", model: "opus", effort: "high", planFirst: false, by: "board", reason: "idle-fill" }]);
  assert.deepEqual(logOf(marked, "A11-2"), logOf(first, "A11-2"));
  assert.deepEqual(markQueuedBy(first, ["A11-9"], { by: "board", reason: "idle-fill" }), first, "a key with no log is left alone");
});
