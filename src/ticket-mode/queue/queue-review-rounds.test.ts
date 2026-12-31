/**
 * The review rounds queued on a run that has ended or is parked: feedback, conflicts and red checks, Respond to review, the cap on the board's own rounds, and Publish.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { runStatus } from "../board-view/pull-status-and-notes/status-and-holds.ts";
import { emptyQueue, loadQueue, saveQueue } from "../queue-store/queue.ts";
import { nextStarts } from "../queue-store/queue/starts.ts";
import { keepQueueHeads } from "./merge/queue-merge-queue.ts";
import { retry } from "./person-actions/queue-retry.ts";
import { talk } from "./person-actions/talk.ts";
import { enqueue, type Outcome, type Queue } from "./queue-entries-and-outcomes.ts";
import { choice, endedWith, entryOfA, GREEN_HEAD, keys, pr, readyToMerge, ticket } from "./queue-fixture.ts";
import { approve, checkRound, conflictRound, feedbackRound, finish, holdForSession, keepCheckHeads, markPublishRunning, markPublishStarting, markResumed, markRunning, markStarting, MAX_FEEDBACK_ROUNDS, park, pauseQueue, publishDone, publishFailed, queuePublish, recordCheckHeads, recordTrackerStates, respond, resumeQueue } from "./queue-transitions.ts";
import { decisionsRound } from "./rounds/queue-decisions.ts";

/** Ticket A started on a three-slot queue, running on worker w1 in pane w1:p1. */
const runningA = (): Queue => {
  const queued = enqueue(emptyQueue(3), [ticket("A")], { choice, now: 1 });
  const started = markStarting(queued, "A", { now: 2 });
  return markRunning(started, "A", { workspace: "w1", pane: "w1:p1" });
};

test("new feedback on a run Ready to merge queues a review round at the end that answers it, resuming the worker and keeping its Slack link", () => {
  const published = { link: "https://slack/1", at: 4 };
  const queue = feedbackRound(readyToMerge({ published }), "A", { feedback: "New review feedback on x", now: 9 });
  assert.deepEqual(keys(queue), ["B", "A"]);
  assert.deepEqual(entryOfA(queue), { ticket: ticket("A"), repos: [], model: "opus", effort: "high", session: "s1", published, review: [pr], phase: "queued", queuedAt: 9,
    feedback: "New review feedback on x", rounds: 1, ciSince: 2 });
});

test("a run the board does not watch gets no round: awaiting a person's review, parked, merged, or handed back", () => {
  const live = runningA();
  for (const [why, queue] of [
    ["awaiting review", endedWith({ kind: "draft-pr", prs: [pr] })], ["live", live], ["parked", park(live, "A", { outcome: { kind: "no-outcome" }, now: 3 })],
    ["merged", readyToMerge({ pullStates: { [pr.url]: "merged" } })], ["handed back", readyToMerge({ handedBack: "x" })],
  ] as const) assert.deepEqual(feedbackRound(queue, "A", { feedback: "f", now: 9 }), queue, why);
});

test("after three rounds of its own, the next feedback goes to the cap round's deciding agent, on any machine (A11-495); a run handed back is answered with Respond to review, which lets the board carry on", () => {
  assert.equal(MAX_FEEDBACK_ROUNDS, 3);
  const third = readyToMerge({ rounds: 2 });
  assert.equal(entryOfA(feedbackRound(third, "A", { feedback: "f", now: 9 })).rounds, 3, "the third round still starts");
  const fourth = feedbackRound(readyToMerge({ rounds: 3 }), "A", { feedback: "a failing check", now: 9 });
  assert.deepEqual([entryOfA(fourth).phase, entryOfA(fourth).rounds, entryOfA(fourth).handedBack, entryOfA(fourth).capRound], ["queued", 3, undefined, { latest: "a failing check" }], "a deciding agent's round, counting no round, and no person");
  const handed = readyToMerge({ rounds: 3, handedBack: "The pull requests keep getting feedback: the board answered 3 rounds on its own and stopped." });
  assert.deepEqual(approve(handed, "A", 10), handed, "its pull requests are ready: Approve is for drafts");
  const asked = entryOfA(respond(handed, "A", { now: 10 }));
  assert.deepEqual([asked.phase, asked.rounds, asked.handedBack, asked.feedback, asked.asked], ["queued", undefined, undefined, undefined, true],
    "Respond to review starts the count again");
});

/**
 * A conflict on the pull request `pr` at a base that is new to the run.
 * A conflict round answers no review, so it is no round of the board's own. The run is told how often its pull request conflicted.
 */
const ON_PR = { [pr.url]: { base: "base-1" } };

/**
 * A run, A, parked on `outcome` with its workspace open, after a review round that resumed session `s1` and holds the pull request `pr`.
 * @param outcome how run A was parked
 * @param fields the entry's own fields, set over run A once it is parked
 */
function parkedOn(outcome: Outcome, fields: Record<string, unknown> = {}): Queue {
  const twoQueued = enqueue(emptyQueue(3), [ticket("A"), ticket("B")], { choice, now: 1 });
  const queue = markRunning(markStarting(twoQueued, "A", { now: 2 }), "A", { workspace: "w1", pane: "w1:p1" });
  const parked = park(queue, "A", { outcome, now: 3, record: { session: "s1" } });
  return { ...parked, entries: parked.entries.map((each) => (each.ticket.key === "A" ? { ...each, review: [pr], pullStates: { [pr.url]: "open" }, ...fields } : each)) };
}

test("A11-89: a parked run whose pull request conflicts is queued as a review round that resumes its worker, keeps its session, and holds no workspace", () => {
  const queue = conflictRound(parkedOn({ kind: "needs-human", reason: "which colour?" }), "A", { feedback: "a conflict line", now: 9, on: ON_PR });
  assert.deepEqual(keys(queue), ["B", "A"]);
  assert.deepEqual(entryOfA(queue), { ticket: ticket("A"), repos: [], model: "opus", effort: "high", session: "s1", review: [pr], phase: "queued", queuedAt: 9,
    feedback: `Conflict 1 on #${pr.url.split("/").pop()}:\na conflict line`, rounds: 0, conflictRounds: { [pr.url]: 1 }, conflictBase: { [pr.url]: "base-1" }, ciSince: 2 });
});

test("A11-89: a parked run whose conflict is at the base it was last asked to resolve, with its rounds used, is left parked with no handedBack, and a run the board watches or does not resume is left as it is", () => {
  const capped = parkedOn({ kind: "needs-human", reason: "x" }, { rounds: 3, conflictBase: { [pr.url]: "base-1" } });
  assert.deepEqual(conflictRound(capped, "A", { feedback: "a conflict line", now: 9, on: ON_PR }), capped, "nothing queued at the cap");
  assert.equal(entryOfA(conflictRound(capped, "A", { feedback: "a conflict line", now: 9, on: ON_PR })).handedBack, undefined, "no handedBack: a parked run reads Needs you already");
  for (const [why, queue] of [
    ["stopped", parkedOn({ kind: "stopped" })], ["checked", parkedOn({ kind: "checked", reason: "nothing to do" })], ["a draft", parkedOn({ kind: "draft-pr", prs: [pr] })],
    ["watched", readyToMerge()], ["tracker completed", parkedOn({ kind: "needs-human", reason: "x" }, { trackerState: "completed" })],
  ] as const) assert.deepEqual(conflictRound(queue, "A", { feedback: "a conflict line", now: 9, on: ON_PR }), queue, why);
});

test("Publish queues one run for the ticked runs Ready to merge with their open pull requests, refusing any other run and a second publish", () => {
  const ready = readyToMerge();
  const queued = queuePublish(ready, ["A"], { now: 36 });
  assert.deepEqual(queued.publish, { id: "p10", keys: ["A"], prs: [pr], phase: "queued", queuedAt: 36 });
  assert.throws(() => queuePublish(queued, ["A"], { now: 37 }), /a publish run is under way/);
  assert.throws(() => queuePublish(ready, ["B"], { now: 37 }), /B is not Ready to merge/);
  assert.throws(() => queuePublish(readyToMerge({ published: { link: null, at: 1 } }), ["A"], { now: 37 }), /A is not Ready to merge/, "no double posting");
  assert.throws(() => queuePublish(ready, [], { now: 37 }), /tick at least one/);
  assert.doesNotThrow(() => queuePublish(publishFailed(queued, "x", 40), ["A"], { now: 41 }), "a finished publish run is no bar to the next");
});

test("Publish on a machine that publishes before review queues a run awaiting only its review, refuses it by default, and refuses a draft, red checks or an unread head under either setting", () => {
  const unreviewed = (options: Partial<Record<"fields" | "head", Record<string, unknown>>> = {}) => {
  const { fields = {}, head = {} } = options;
  return readyToMerge({ pullHeads: { [pr.url]: { ...GREEN_HEAD, approved: false, review: "none", ...head } }, ...fields });
};
  assert.deepEqual(queuePublish(unreviewed(), ["A"], { now: 36, when: "awaiting-review" }).publish?.keys, ["A"]);
  assert.deepEqual(queuePublish(readyToMerge(), ["A"], { now: 36, when: "awaiting-review" }).publish?.keys, ["A"], "Ready to merge still publishes");
  assert.throws(() => queuePublish(unreviewed(), ["A"], { now: 36 }), /A is not Ready to merge, so it cannot be published/, "the default is today's");
  assert.throws(() => queuePublish(unreviewed(), ["A"], { now: 36, when: "ready-to-merge" }), /A is not Ready to merge, so/);
  for (const [why, queue] of [["red", unreviewed({ head: { red: ["gate"] } })], ["running", unreviewed({ head: { pending: ["suite"] } })], ["not read yet", readyToMerge({ pullHeads: {} })],
    ["a draft", unreviewed({ fields: { outcome: { kind: "draft-pr", prs: [pr] } } })], ["published", unreviewed({ fields: { published: { link: null, at: 1 } } })]] as const) {
    assert.throws(() => queuePublish(queue, ["A"], { now: 36, when: "awaiting-review" }), /A is not Ready to merge, nor awaiting only its review/, why);
  }
});

test("a publish run holds a slot while it is live, starts while workers are paused, and its result marks its runs Published or leaves them as they were", () => {
  const queued = queuePublish(pauseQueue(readyToMerge()), ["A"], { now: 36 });
  const running = markPublishRunning(markPublishStarting(queued, 37), "w9", "w9:p1");
  const withCD = enqueue(running, [ticket("C"), ticket("D")], { choice, now: 38 });
  assert.equal(nextStarts({ ...resumeQueue(withCD), max: 2 }, { load: 1, cores: 8 }).length, 1, "it holds one of two slots");
  const done = publishDone(running, ["https://slack/1", "https://slack/2"], 50);
  assert.deepEqual(entryOfA(done).published, { link: "https://slack/1", at: 50 }, "the first link");
  assert.deepEqual([done.publish?.phase, done.publish?.workspace, done.publish?.pane], ["finished", undefined, undefined]);
  const failed = publishFailed(running, "no channel for nbl-ui-netbox", 50);
  assert.deepEqual([entryOfA(failed).published, failed.publish?.failure], [undefined, "no channel for nbl-ui-netbox"]);
  const path = join(temporaryDirectory("ticket-queue-publish-"), "queue.json");
  saveQueue(path, done);
  assert.deepEqual(loadQueue(path, 3).publish, done.publish, "the publish run survives a restart of the board");
});

test("Respond to review queues a round now on a run Ready to merge or Published, resuming the worker", () => {
  const published = { link: "https://slack/1", at: 4 };
  const queue = respond(readyToMerge({ published, rounds: 2 }), "A", { now: 9 });
  assert.deepEqual(keys(queue), ["B", "A"]);
  assert.deepEqual(entryOfA(queue), { ticket: ticket("A"), repos: [], model: "opus", effort: "high", session: "s1", published, review: [pr], phase: "queued", queuedAt: 9, asked: true, ciSince: 2 });
});

test("A11-154: Respond to review queues a round on a finished run with a pull request open whatever its outcome ended on, resuming the worker", () => {
  const open = { review: [pr], pullStates: { [pr.url]: "open" } };
  for (const outcome of [
    { kind: "needs-human", reason: "which colour?" }, { kind: "crashed", reason: "herdr finds no agent in its workspace" }, { kind: "no-outcome" }, { kind: "wrong-repo", where: "a11ign/control" },
    { kind: "ready-pr", prs: [pr] }, { kind: "reviewed", prs: [pr] },
  ] as const) {
    const asked = entryOfA(respond(endedWith(outcome, open), "A", { now: 9 }));
    assert.deepEqual([asked.phase, asked.review, asked.session, asked.asked, asked.outcome], ["queued", [pr], "s1", true, undefined], outcome.kind);
  }
});

test("A11-154: Respond to review on a run whose pull requests are drafts approves them, marking them ready and starting the same round", () => {
  const draft = endedWith({ kind: "draft-pr", prs: [pr] }, { pullStates: { [pr.url]: "open" } });
  assert.deepEqual(respond(draft, "A", { now: 9 }), approve(draft, "A", 9));
  assert.deepEqual([entryOfA(respond(draft, "A", { now: 9 })).phase, entryOfA(respond(draft, "A", { now: 9 })).review], ["queued", [pr]]);
});

test("A11-154: Respond to review that cannot act throws the reason, and changes nothing", () => {
  const live = runningA();
  const queued = respond(readyToMerge(), "A", { now: 9 });
  const refused: [string, Queue, RegExp][] = [
    ["a run not on the board", readyToMerge(), /Z is not on the board/],
    ["a run still running", live, /A is still running/],
    ["a run not yet run", enqueue(emptyQueue(3), [ticket("A")], { choice, now: 1 }), /A has not run yet/],
    ["a round already queued", queued, /a round is already queued for A/],
    ["a talk session already queued", talk(readyToMerge(), "A", 9), /a talk session is already queued for A/],
    ["no pull request open", endedWith({ kind: "needs-human", reason: "x" }), /A has no pull request open/],
    ["a merged pull request", readyToMerge({ pullStates: { [pr.url]: "merged" } }), /A has no pull request open/],
    ["completed in the tracker", recordTrackerStates(readyToMerge(), new Map([["A", "completed"]])), /A's ticket is completed in the tracker, so there is nothing to respond to/],
    ["canceled in the tracker", recordTrackerStates(readyToMerge(), new Map([["A", "canceled"]])), /A's ticket is closed in the tracker/],
    ["a workspace still open", readyToMerge({ workspace: "w1" }), /A's workspace is open/],
  ];
  for (const [why, queue, reason] of refused) {
    const key = why === "a run not on the board" ? "Z" : "A";
    assert.throws(() => respond(queue, key, { now: 9 }), reason, why);
  }
});

test("A11-125: Respond to review on a run the board handed back at its cap for a conflict (one it does not watch, since A11-495: here one that crashed) carries the conflict lines, and a retry keeps them while no other round does", () => {
  const conflict = "https://github.com/x/app/pull/1 conflicts with its base branch main.";
  const unwatched = () => endedWith({ kind: "crashed", reason: "gone" }, { review: [pr], pullStates: { [pr.url]: "open" }, rounds: 3 });
  const handed = checkRound(unwatched(), "A", { feedback: conflict, now: 9, heads: {} });
  assert.match(entryOfA(handed).handedBack ?? "", /The latest: https:\/\/github\.com\/x\/app\/pull\/1 conflicts with its base branch main\./);
  const asked = entryOfA(respond(handed, "A", { now: 10 }));
  assert.deepEqual([asked.asked, asked.conflict, asked.handedBack], [true, conflict, undefined], "the round names the conflict it answers");
  const responded = respond(handed, "A", { now: 10 });
  const restarted = markRunning(markStarting(responded, "A", { now: 10 }), "A", { workspace: "w2", pane: "w2:p1" });
  const crashed = finish(restarted, "A", { outcome: { kind: "crashed", reason: "x" }, now: 11 });
  assert.equal(entryOfA(retry(crashed, "A", { now: 12 })).conflict, conflict, "a retried round keeps the conflict it answers");
  const checkedQueue = checkRound(unwatched(), "A", { feedback: "a failing check", now: 9, heads: {} });
  const checked = entryOfA(respond(checkedQueue, "A", { now: 10 }));
  assert.equal(checked.conflict, undefined, "a check that fails is no conflict, so the round has none");
  const mergeReady = readyToMerge({ conflict });
  assert.equal(entryOfA(feedbackRound(mergeReady, "A", { feedback: "a board round", now: 9 })).conflict, undefined, "a board round drops it");
  const endedDraft = endedWith({ kind: "draft-pr", prs: [pr] }, { pullStates: { [pr.url]: "open" }, conflict });
  assert.equal(entryOfA(approve(endedDraft, "A", 9)).conflict, undefined, "an approved round drops it");
});

test("a review round that failed is retried as the same round: its feedback, its asking and its count of the board's own rounds stay", () => {
  const round = feedbackRound(readyToMerge({ rounds: 1 }), "A", { feedback: "f", now: 9 });
  const crashed = finish(markRunning(markStarting(round, "A", { now: 10 }), "A", { workspace: "w2", pane: "w2:p1" }), "A", { outcome: { kind: "crashed", reason: "x" }, now: 11 });
  const retried = entryOfA(retry(crashed, "A", { now: 12 }));
  assert.deepEqual([retried.feedback, retried.rounds, retried.review], ["f", 2, [pr]], "the cap cannot be escaped by a retry");
  const asked = respond(readyToMerge(), "A", { now: 9 });
  const failed = finish(markRunning(markStarting(asked, "A", { now: 10 }), "A", { workspace: "w2", pane: "w2:p1" }), "A", { outcome: { kind: "crashed", reason: "x" }, now: 11 });
  assert.equal(entryOfA(retry(failed, "A", { now: 12 })).asked, true);
});

test("Publish posts each ticked run once, and a run queued for another round while it posts is still Published", () => {
  assert.deepEqual(queuePublish(readyToMerge(), ["A", "A"], { now: 36 }).publish?.prs, [pr], "a run ticked twice is posted once");
  const readyQueue = readyToMerge();
  const publishQueued = queuePublish(readyQueue, ["A"], { now: 36 });
  const publishing = markPublishRunning(markPublishStarting(publishQueued, 37), "w9", "w9:p1");
  const meanwhile = respond(publishing, "A", { now: 40 });
  assert.deepEqual(entryOfA(publishDone(meanwhile, ["https://slack/1"], 50)).published, { link: "https://slack/1", at: 50 });
});

const ANSWERED = { [pr.url]: { head: "h1", step: "round" as const } };

test("A11-154: a round started on red checks records the head it answers, and the round, its end and a retried round all carry it", () => {
  const queue = feedbackRound(readyToMerge(), "A", { feedback: "test failed on the head commit", now: 9, heads: ANSWERED });
  assert.deepEqual([entryOfA(queue).phase, entryOfA(queue).rounds, entryOfA(queue).checkHeads], ["queued", 1, ANSWERED]);
  const running = markRunning(markStarting(queue, "A", { now: 10 }), "A", { workspace: "w2", pane: "w2:p1" });
  const ended = finish(running, "A", { outcome: { kind: "reviewed", prs: [pr] }, now: 11 });
  assert.deepEqual(entryOfA(ended).checkHeads, ANSWERED, "a head that stays red after its round is not answered twice");
  const crashed = finish(running, "A", { outcome: { kind: "crashed", reason: "x" }, now: 11 });
  assert.deepEqual(entryOfA(retry(crashed, "A", { now: 12 })).checkHeads, ANSWERED, "a retried round still knows the head");
  assert.deepEqual(entryOfA(respond(ended, "A", { now: 12 })).checkHeads, ANSWERED, "so does the round a person asks for");
  const readyForFeedback = readyToMerge();
  assert.equal(entryOfA(feedbackRound(readyForFeedback, "A", { feedback: "review feedback", now: 9 })).checkHeads, undefined, "a round that answers no check records none");
});

test("A11-154: red checks wake a run that ended needs-human, crashed or with no outcome, as they wake a run Ready to merge, and no other", () => {
  const open = { review: [pr], pullStates: { [pr.url]: "open" } };
  for (const outcome of [{ kind: "needs-human", reason: "which colour?" }, { kind: "crashed", reason: "x" }, { kind: "no-outcome" }, { kind: "wrong-repo", where: "a11ign/control" }] as const) {
    const queue = checkRound(endedWith(outcome, open), "A", { feedback: "test failed on the head commit", now: 9, heads: ANSWERED });
    assert.deepEqual([entryOfA(queue).phase, entryOfA(queue).rounds, entryOfA(queue).feedback, entryOfA(queue).checkHeads, entryOfA(queue).session], ["queued", 1, "test failed on the head commit", ANSWERED, "s1"], outcome.kind);
  }
  const parked = checkRound(parkedOn({ kind: "needs-human", reason: "which colour?" }), "A", { feedback: "test failed on the head commit", now: 9, heads: ANSWERED });
  assert.deepEqual([entryOfA(parked).phase, entryOfA(parked).workspace], ["queued", undefined], "a parked run's round holds no workspace (the pool closed it)");
  for (const [why, queue] of [
    ["stopped", endedWith({ kind: "stopped" }, open)], ["checked", endedWith({ kind: "checked", reason: "nothing to do" }, open)], ["a draft", endedWith({ kind: "draft-pr", prs: [pr] }, open)],
    ["merged", endedWith({ kind: "needs-human", reason: "x" }, { review: [pr], pullStates: { [pr.url]: "merged" } })],
    ["completed in the tracker", endedWith({ kind: "needs-human", reason: "x" }, { ...open, trackerState: "completed" })], ["live", runningA()],
  ] as const) assert.deepEqual(checkRound(queue, "A", { feedback: "f", now: 9, heads: ANSWERED }), queue, why);
});

function assertCapHandsBack(outcome: Outcome, open: Record<string, unknown>): void {
  const handed = checkRound(endedWith(outcome, open), "A", { feedback: "test failed on the head commit", now: 9, heads: ANSWERED });
  assert.deepEqual([entryOfA(handed).phase, entryOfA(handed).rounds, entryOfA(handed).checkHeads], ["finished", MAX_FEEDBACK_ROUNDS, ANSWERED], `${outcome.kind}: no round, and the head is answered`);
  assert.match(entryOfA(handed).handedBack ?? "", /board answered 3 rounds on its own and stopped\. Respond to review starts another\. The latest: test failed on the head commit/, outcome.kind);
  assert.equal(runStatus(entryOfA(handed)), "needs-you", `${outcome.kind}: reads Needs you`);
  const asked = entryOfA(respond(handed, "A", { now: 10 }));
  assert.deepEqual([asked.phase, asked.rounds, asked.handedBack, asked.asked], ["queued", undefined, undefined, true], `${outcome.kind}: Respond starts the count again`);
}

test("A11-154: at the cap on the board's own rounds, red checks hand a run the board does not watch to a person, who answers with Respond to review; a watched one goes to the cap round's deciding agent (A11-495)", () => {
  const open = { review: [pr], pullStates: { [pr.url]: "open" }, rounds: MAX_FEEDBACK_ROUNDS };
  const routed = entryOfA(checkRound(endedWith({ kind: "ready-pr", prs: [pr] }, open), "A", { feedback: "test failed on the head commit", now: 9, heads: ANSWERED }));
  assert.deepEqual([routed.phase, routed.rounds, routed.handedBack, routed.capRound], ["queued", MAX_FEEDBACK_ROUNDS, undefined, { latest: "test failed on the head commit" }], "ready-pr: the deciding agent's round");
  for (const outcome of [{ kind: "needs-human", reason: "x" }, { kind: "crashed", reason: "x" }] as const) assertCapHandsBack(outcome, open);
  const endedHuman = endedWith({ kind: "needs-human", reason: "x" }, open);
  assert.equal(entryOfA(conflictRound(endedHuman, "A", { feedback: "a conflict line", now: 9, on: ON_PR })).handedBack, undefined, "a conflict alone still hands nothing back");
});

test("A11-154: what a rerun or a name for a person records is kept for the finished run only", () => {
  const heads = { [pr.url]: { head: "h1", step: "rerun" as const, note: "Reran test on h1: a runner was lost" } };
  const readyForHeads = readyToMerge();
  assert.deepEqual(entryOfA(recordCheckHeads(readyForHeads, "A", heads)).checkHeads, heads);
  const running = runningA();
  assert.deepEqual(recordCheckHeads(running, "A", heads), running, "a run that is not finished records none");
});

test("HEY-194: what a pass made is merged into a finished run and into a queued review round, and nothing else", () => {
  const other = "https://github.com/o/r/pull/9";
  const kept = { head: "h0", step: "rerun" as const, note: "kept" };
  const made = { head: "h1", step: "rerun" as const, note: "made" };
  const keptQueue = { head: "h0", step: "asked" as const, removals: 0, armAskedAt: 5 };
  const madeQueue = { head: "h1", step: "asked" as const, removals: 0, armAskedAt: 9 };
  const holding = (fields: Record<string, unknown>) => readyToMerge({ checkHeads: { [other]: kept }, queueHeads: { [other]: keptQueue }, ...fields });
  const finished = holding({});
  const round = respond(finished, "A", { now: 9 });
  assert.equal(entryOfA(round).phase, "queued", "POSITIVE CONTROL: Respond hands the finished run a round");
  for (const [name, queue] of [["a finished run", finished], ["a queued review round", round]] as const) {
    assert.deepEqual(entryOfA(keepCheckHeads(queue, "A", { [pr.url]: made })).checkHeads, { [other]: kept, [pr.url]: made }, `${name}: checks merged, the URL it held kept`);
    assert.deepEqual(entryOfA(keepQueueHeads(queue, "A", { [pr.url]: madeQueue })).queueHeads, { [other]: keptQueue, [pr.url]: madeQueue }, `${name}: queue heads merged, the URL it held kept`);
  }
  assert.deepEqual(entryOfA(keepCheckHeads(finished, "A", { [other]: made })).checkHeads, { [other]: made }, "a URL the pass made replaces the one the entry held");
  const fresh = enqueue(emptyQueue(3), [ticket("A")], { choice, now: 1 });
  assert.equal(entryOfA(fresh).review, undefined);
  assert.deepEqual(keepCheckHeads(fresh, "A", { [pr.url]: made }), fresh, "a queued entry that is no review round is left as it is");
  assert.deepEqual(keepQueueHeads(fresh, "A", { [pr.url]: madeQueue }), fresh, "and so are its queue heads");
  const running = runningA();
  assert.deepEqual(keepCheckHeads(running, "A", { [pr.url]: made }), running, "a run that is working holds none");
});

test("A11-154: a queued round a working Talk session holds back is not started and holds no slot, and is started once the hold is lifted", () => {
  const round = respond(readyToMerge(), "A", { now: 9 });
  const resumed = resumeQueue(round);
  assert.ok(nextStarts(resumed, { load: 1, cores: 8 }).some((each) => each.ticket.key === "A"), "POSITIVE CONTROL: with no hold it starts");
  const held = holdForSession(resumed, "A", { wait: "Waits for the Talk session in w3 to end" });
  assert.equal(entryOfA(held).sessionWait, "Waits for the Talk session in w3 to end");
  assert.ok(nextStarts(held, { load: 1, cores: 8 }).every((each) => each.ticket.key !== "A"), "it waits");
  const ahead = (queue: Queue): Queue => ({ ...queue, max: 1, entries: [entryOfA(queue), ...queue.entries.filter((each) => each.ticket.key !== "A")] });
  assert.deepEqual(nextStarts(ahead(resumed), { load: 1, cores: 8 }).map((each) => each.ticket.key), ["A"], "POSITIVE CONTROL: first in the queue and free, it takes the one slot");
  assert.deepEqual(nextStarts(ahead(held), { load: 1, cores: 8 }).map((each) => each.ticket.key), ["B"], "held, it takes no slot another run could use");
  const released = holdForSession(held, "A", { wait: undefined });
  assert.equal(entryOfA(released).sessionWait, undefined);
  assert.ok(nextStarts(released, { load: 1, cores: 8 }).some((each) => each.ticket.key === "A"), "and starts once the hold is lifted");
  const closed = holdForSession(released, "A", { wait: undefined, note: "Closed the Talk session in w3 before this round" });
  assert.equal(entryOfA(closed).sessionNote, "Closed the Talk session in w3 before this round");
  assert.equal(entryOfA(holdForSession(closed, "A", { wait: undefined })).sessionNote, "Closed the Talk session in w3 before this round", "a pass that closes nothing keeps what an earlier one said");
  const started = markStarting(holdForSession(resumed, "A", { wait: "Waits for the Talk session in w3 to end" }), "A", { now: 30 });
  assert.deepEqual([entryOfA(started).sessionWait, entryOfA(started).phase], [undefined, "starting"], "a run that starts holds no wait");
  const ended = finish(markRunning(markStarting(closed, "A", { now: 30 }), "A", { workspace: "w4", pane: "w4:p1" }), "A", { outcome: { kind: "reviewed", prs: [pr] }, now: 31 });
  assert.equal(entryOfA(ended).sessionNote, undefined, "the note is the round's, and goes when it ends");
  const finished = readyToMerge();
  assert.deepEqual(holdForSession(finished, "A", { wait: "x" }), finished, "a run that is not queued is left alone");
});

test("A11-154: a hand-back goes when the run is answered in its terminal and ends again, and Respond is refused on a run that concluded or was stopped", () => {
  const handed = checkRound(parkedOn({ kind: "needs-human", reason: "which colour?" }, { rounds: MAX_FEEDBACK_ROUNDS }), "A", { feedback: "test failed", now: 9, heads: ANSWERED });
  assert.match(entryOfA(handed).handedBack ?? "", /keep getting feedback/);
  const resumed = markResumed(handed, "A");
  assert.deepEqual([entryOfA(resumed).phase, entryOfA(resumed).handedBack], ["running", undefined], "the person answered the agent: the hand-back is spent");
  const ended = finish(resumed, "A", { outcome: { kind: "ready-pr", prs: [pr] }, now: 20 });
  assert.deepEqual([entryOfA(ended).handedBack, runStatus(entryOfA(ended))], [undefined, "awaiting-review"], "so the run reads what it ended on");
  const open = { review: [pr], pullStates: { [pr.url]: "open" } };
  assert.throws(() => respond(endedWith({ kind: "checked", reason: "nothing to do" }, open), "A", { now: 9 }), /A concluded \(checked\): there is nothing for a worker to answer/);
  assert.throws(() => respond(endedWith({ kind: "stopped" }, open), "A", { now: 9 }), /A was stopped/);
});

test("HEY-206: Respond accepts a partial run with a pull request open whose ticket is completed", () => {
  const asked = entryOfA(respond(readyToMerge({ partial: "step 2 of 3", trackerState: "completed" }), "A", { now: 9 }));
  assert.deepEqual([asked.phase, asked.asked], ["queued", true]);
});

test("HEY-206: a change of the Decisions starts no round for a partial run whose ticket is completed, and holds the lines", () => {
  const marked = entryOfA(decisionsRound(readyToMerge({ partial: "step 2 of 3", trackerState: "completed" }), "A", { added: ["a new decision"], now: 9 }));
  assert.deepEqual([marked.phase, marked.decisionsPending?.added], ["finished", ["a new decision"]]);
});
