/**
 * The next steps of a partial run: the step a merged pull request finished, the step queued after it, the plan's step count, and the After-merge lines of a completed run.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { withoutKeys } from "../../../lib/values/without-keys.ts";
import { runStatus } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import { emptyQueue, queueAsRead } from "../../queue-store/queue.ts";
import { afterMergeDue, afterMergeUnposted, markAfterMergePosted, markAfterMergeUnposted, passOverOldAfterMerge, recordAfterMerge } from "../merge/queue-after-merge.ts";
import { retry } from "../person-actions/queue-retry.ts";
import { talk } from "../person-actions/talk.ts";
import { enqueue, type Outcome, type Queue, recordMove } from "../queue-entries-and-outcomes.ts";
import { talkRound } from "../queue-entries-and-outcomes/resumed-rounds.ts";
import { choice, queuedA, ticket } from "../queue-fixture.ts";
import { approve, finish, markRunning, markStarting, recordPaths, recordPullStates, resumeQueue } from "../queue-transitions.ts";
import { planDone } from "../queue-transitions/plan-done.ts";
import { replan } from "../ticket-reads/queue-ticket-text.ts";
import { clearPartial, nextStepRuns, planStepsUnread, queueNextStep, recordPlanSteps } from "./queue-next-step.ts";

const FIRST_STEP_PR = "https://github.com/a11ign/agent-org/pull/1811";

const SECOND_STEP_PR = "https://github.com/a11ign/agent-org/pull/1812";

/**
 * Ticket A, planned and run: a worker on a session ended on a partial pull request that merged, with its plan paths, a state move and an earlier step.
 * Its merged pull request's body declares nothing that overrules the outcome, so the partial is acted on as the worker wrote it.
 * @param partial the partial the worker declared on its outcome
 * @param over the entry's own fields, set over run A's entry
 */
const mergedPartial = (partial: string, over: Partial<Queue["entries"][number]> = {}) => {
  const enqueued = enqueue(emptyQueue(1), [ticket("A")], { choice, now: 0 });
  const starting = markStarting(enqueued, "A", { now: 1 });
  let queue = finish(markRunning(starting, "A", { workspace: "w1", pane: "w1:p1" }), "A", { outcome: { kind: "ready-pr", prs: [{ repo: "agent-org", url: FIRST_STEP_PR }], partial }, now: 9 });
  queue = recordPullStates(recordMove(queue, "A", { from: "Todo", to: "In Progress" }), new Map([["A", { [FIRST_STEP_PR]: "merged" as const }]]));
  return { ...queue, entries: queue.entries.map((entry) => ({ ...entry, session: "session-1", planned: true, paths: ["atomaut:src/a.ts"], plannedRepo: "agent-org", projectRepo: "agent-org", declared: { kind: "none" as const, urls: [FIRST_STEP_PR] }, ...over })) };
};

test("A11-168: queueNextStep appends the merged step and its pull requests, and drops partial, session, outcome, pull states and movedFrom", () => {
  const finished = mergedPartial("step 1 of 2: the rest");
  const [next] = queueNextStep(finished, "A", { step: { step: 1, of: 2, prs: [FIRST_STEP_PR] }, now: 50 }).entries;
  assert.deepEqual(next.steps, [{ step: 1, of: 2, prs: [FIRST_STEP_PR] }]);
  assert.deepEqual([next.phase, next.queuedAt, next.ticket.key, next.model, next.effort, next.planned, next.paths, next.plannedRepo, next.projectRepo],
    ["queued", 50, "A", "opus", "high", true, ["atomaut:src/a.ts"], "agent-org", "agent-org"], "the ticket, model, effort, plan paths and repositories are kept");
  for (const dropped of ["session", "outcome", "partial", "pullStates", "movedFrom", "plan", "review", "trackerState", "finishedAt", "startedAt", "workspace"] as const) assert.equal(next[dropped], undefined, dropped);
  const [second] = queueNextStep(mergedPartial("step 2 of 3", { steps: next.steps }), "A", { step: { step: 2, of: 3, prs: [SECOND_STEP_PR] }, now: 60 }).entries;
  assert.deepEqual(second.steps?.map(({ step }) => step), [1, 2], "a later step is appended after the earlier one");
});

const STEP_PATHS = { "1": ["atomaut:src/a.ts"], "2": ["atomaut:src/b/"] };

test("A11-175: recordPaths records the step sections' paths beside the plan's, replaces them when the plan is read again, and leaves a run that has started as it is", () => {
  const queued = resumeQueue(enqueue(emptyQueue(2), [ticket("A"), ticket("B")], { choice, now: 1 }));
  const read = recordPaths(queued, new Map([["A", ["atomaut:src/a.ts", "atomaut:src/b/"]], ["B", ["atomaut:src/"]]]), new Map<string, Record<string, readonly string[]>>([["A", STEP_PATHS], ["B", {}]]));
  assert.deepEqual(read.entries.map((entry) => [entry.paths, entry.stepPaths]), [[["atomaut:src/a.ts", "atomaut:src/b/"], STEP_PATHS], [["atomaut:src/"], undefined]], "a plan whose steps list no paths records none");
  const again = recordPaths(read, new Map([["A", ["atomaut:src/a.ts"]]]), new Map());
  assert.equal(again.entries[0].stepPaths, undefined, "a plan read again that has none drops what was recorded");
  assert.deepEqual(recordPaths(queued, new Map([["A", ["atomaut:src/a.ts"]]])).entries[0].stepPaths, undefined, "and callers that read no step sections record none");
  const started = markStarting(read, "A", { now: 5 });
  assert.deepEqual(recordPaths(started, new Map([["A", ["atomaut:x/"]]]), new Map([["A", { "1": ["atomaut:x/"] }]])).entries.find((entry) => entry.ticket.key === "A")?.stepPaths, STEP_PATHS, "a run that has started keeps what it started with");
});

test("A11-175: a queued run whose plan is written again drops the paths of its steps with the plan's paths", () => {
  const enqueuedQueued = enqueue(emptyQueue(1), [ticket("A")], { choice, now: 1 });
  const queued = recordPaths(resumeQueue(enqueuedQueued), new Map([["A", ["atomaut:src/a.ts"]]]), new Map([["A", STEP_PATHS]]));
  assert.deepEqual(queued.entries[0].stepPaths, STEP_PATHS);
  const [again] = replan(queued, "A", { plan: { model: "opus", effort: "max" }, previous: [], change: undefined }).entries;
  assert.deepEqual([again.paths, again.stepPaths], [undefined, undefined]);
});

test("A11-175: the next step's run carries the step sections' paths with the plan's, and so does a review round, a talk session and a retried review", () => {
  const finished = mergedPartial("step 1 of 2: the rest", { stepPaths: STEP_PATHS });
  const [next] = queueNextStep(finished, "A", { step: { step: 1, of: 2, prs: [FIRST_STEP_PR] }, now: 50 }).entries;
  assert.deepEqual(next.stepPaths, STEP_PATHS, "the next step is queued with every step's paths, and reads its own from them");
  assert.deepEqual(queueNextStep(mergedPartial("step 1 of 2"), "A", { step: { step: 1, of: 2, prs: [FIRST_STEP_PR] }, now: 50 }).entries[0].stepPaths, undefined, "a plan with none carries none");
  const startingNext = markStarting({ ...emptyQueue(1), entries: [next] }, "A", { now: 51 });
  const runningNext = markRunning(startingNext, "A", { workspace: "w1", pane: "w1:p1" });
  const asked = finish(runningNext, "A", { outcome: { kind: "draft-pr", prs: [{ repo: "agent-org", url: SECOND_STEP_PR }], partial: "step 2 of 2" }, now: 70 });
  const withSession = { ...asked, entries: [{ ...asked.entries[0], session: "s-2" }] };
  assert.deepEqual(approve(withSession, "A", 80).entries[0].stepPaths, STEP_PATHS, "a review round carries them");
  assert.deepEqual(talk(withSession, "A", 90).entries[0].stepPaths, STEP_PATHS, "a talk session carries them");
  const reviewing = { ...withSession, entries: [{ ...approve(withSession, "A", 80).entries[0], phase: "finished" as const, outcome: { kind: "crashed", reason: "boom" } as Outcome }] };
  assert.deepEqual(retry(reviewing, "A", { now: 100 }).entries[0].stepPaths, STEP_PATHS, "a retried review round keeps them");
});

test("A11-168: a queued next step keeps its steps through a review round, a talk session and a retry, so each knows which step it is", () => {
  const [next] = queueNextStep(mergedPartial("step 1 of 3"), "A", { step: { step: 1, of: 3, prs: [FIRST_STEP_PR] }, now: 50 }).entries;
  const startingCrash = markStarting({ ...emptyQueue(1), entries: [next] }, "A", { now: 51 });
  const runningCrash = markRunning(startingCrash, "A", { workspace: "w1", pane: "w1:p1" });
  const crashed = finish(runningCrash, "A", { outcome: { kind: "crashed", reason: "boom" }, now: 52 });
  assert.deepEqual(retry(crashed, "A", { now: 60 }).entries[0].steps, next.steps, "a retried step is still that step");
  const asked = finish({ ...crashed, entries: [{ ...crashed.entries[0], session: "s-2" }] }, "A", { outcome: { kind: "draft-pr", prs: [{ repo: "agent-org", url: SECOND_STEP_PR }], partial: "step 2 of 3" }, now: 70 });
  assert.deepEqual(approve(asked, "A", 80).entries[0].steps, next.steps, "a review round carries them");
});

test("A11-168: a finished run whose partial pull request merged is due its next step, paired with the step it finished and the pull requests that merged", () => {
  const due = nextStepRuns(mergedPartial("step 1 of 9 of the plan"));
  assert.deepEqual(due.map(({ entry, step }) => [entry.ticket.key, step]), [["A", { step: 1, of: 9, prs: [FIRST_STEP_PR] }]]);
  const queue = queueNextStep(mergedPartial("step 1 of 9 of the plan"), "A", { step: due[0].step, now: 70 });
  assert.deepEqual(queue.entries.map((entry) => [entry.phase, entry.steps?.length]), [["queued", 1]]);
  assert.deepEqual(nextStepRuns(queue), [], "a queued run is not due again");
});

test("A11-168: no next step is due for a run with no declaration, an unmerged or closed pull request, a settled ticket, a parked workspace, or a declaration that moves nowhere", () => {
  assert.deepEqual(nextStepRuns(mergedPartial("step 1 of 9", { partial: undefined })), [], "no declaration: the pull request completes the ticket");
  assert.deepEqual(nextStepRuns(mergedPartial("step 1 of 9", { pullStates: { [FIRST_STEP_PR]: "open" } })), [], "still open");
  const closedPull = recordPullStates(mergedPartial("step 1 of 9"), new Map([["A", { [FIRST_STEP_PR]: "closed" as const }]]));
  assert.deepEqual(nextStepRuns(closedPull), [], "closed unmerged");
  assert.deepEqual(nextStepRuns(mergedPartial("step 1 of 9", { trackerState: "completed" })), [], "the tracker finished the ticket");
  assert.deepEqual(nextStepRuns(mergedPartial("step 1 of 9", { workspace: "w1", pane: "w1:p1" })), [], "its workspace is still open");
  for (const partial of ["the settings page", "step 9 of 9", "step 1 of 9"]) {
    const steps = partial === "step 1 of 9" ? [{ step: 1, of: 9, prs: [SECOND_STEP_PR] }] : undefined;
    assert.deepEqual(nextStepRuns(mergedPartial(partial, { steps })), [], partial);
  }
});

test("A11-181: no next step is due, and no plan is counted, for a partial run whose merged bodies the board has not read yet", () => {
  assert.deepEqual(nextStepRuns(mergedPartial("step 1 of 9", { declared: undefined })), [], "the outcome's words are not acted on before the pull request's are read");
  assert.deepEqual(planStepsUnread(mergedPartial("the identity work", { declared: undefined })), []);
  assert.equal(nextStepRuns(mergedPartial("step 1 of 9")).length, 1, "and once read, it is due");
});

test("A11-168: a merged partial run is not Completed: it needs a person while nothing is queued for it, and a queued entry is untouched by queueNextStep unless finished", () => {
  const [entry] = mergedPartial("the settings page").entries;
  assert.equal(runStatus(entry), "needs-you");
  assert.equal(runStatus({ ...entry, partial: undefined }), "completed", "a pull request with no declaration still completes the run");
  const queued = queueNextStep(queuedA(), "A", { step: { step: 1, of: 2, prs: [FIRST_STEP_PR] }, now: 5 });
  assert.deepEqual(queued.entries.map((entry) => entry.steps), [undefined]);
});

test("A11-167: a stale plan written again leaves the run what it had: the record of its move, its merged steps and the overlap it was started past, and the choice it was planned with", () => {
  const move = { from: "Todo", to: "In Progress" };
  const steps = [{ step: 1, of: 2, prs: [] }];
  const overlap = { holder: "B", pull: null, path: "src/a.ts", at: 5 };
  let queue = markStarting(enqueue(emptyQueue(1), [ticket("A")], { choice, now: 0 }), "A", { now: 1 });
  queue = { ...queue, entries: queue.entries.map((entry) => ({ ...entry, movedFrom: move, steps, overlapOverride: overlap, plan: { model: "opus", effort: "max" } })) };
  const [planned] = planDone(queue, "A").entries;
  assert.deepEqual([planned.movedFrom, planned.steps, planned.overlapOverride, planned.plannedWith], [move, steps, overlap, { model: "opus", effort: "max" }]);
  const bare = withoutKeys(queue.entries[0], "movedFrom", "steps", "overlapOverride", "plan");
  assert.equal("movedFrom" in planDone({ ...queue, entries: [bare] }, "A").entries[0], false, "a run with none has none");
});

test("A11-167: a retried review round keeps the text it was briefed with, so it can say what changed, and a retried planned run keeps the choice it was planned with", () => {
  const read = { updatedAt: null, hash: "a".repeat(64), description: "old", readAt: 1 };
  const pr = { repo: "r", url: "https://github.com/x/r/pull/1" };
  const failed = finish({ ...queuedA(), entries: queuedA().entries.map((entry) => ({ ...entry, review: [pr], briefedAgainst: read, plannedWith: { model: "opus", effort: "max" } })) }, "A", { outcome: { kind: "crashed", reason: "x" }, now: 5 });
  const [retried] = retry(failed, "A", { now: 9 }).entries;
  assert.deepEqual([retried.briefedAgainst, retried.plannedWith], [read, { model: "opus", effort: "max" }]);
});

test("A11-173: a done outcome clears the run's partial; checked and reviewed keep it", () => {
  const declared = (outcome: Outcome) => finish(mergedPartial("a live check the chairman runs after merge"), "A", { outcome, now: 20 }).entries[0].partial;
  assert.equal(declared({ kind: "done", reason: "PR merged", evidence: ["e"] }), undefined, "done says nothing remains to build");
  assert.equal(declared({ kind: "checked", reason: "nothing to change" }), "a live check the chairman runs after merge", "checked keeps it");
  assert.equal(declared({ kind: "reviewed", prs: [{ repo: "agent-org", url: FIRST_STEP_PR }] }), "a live check the chairman runs after merge", "reviewed keeps it");
  assert.equal(declared({ kind: "crashed", reason: "boom" }), "a live check the chairman runs after merge", "a crash keeps it");
  assert.equal(clearPartial(mergedPartial("the docs"), "A").entries[0].partial, undefined, "clearPartial drops it on the run it names");
  assert.equal(clearPartial(mergedPartial("the docs"), "B").entries[0].partial, "the docs", "and leaves another run's");
});

test("A11-173: a merged partial run that names no step is due the step after the last recorded one once the plan's size is known, and never before", () => {
  assert.deepEqual(nextStepRuns(mergedPartial("step 2 of the plan (identity)")), [], "a plan not counted yet queues nothing");
  assert.deepEqual(nextStepRuns(mergedPartial("step 2 of the plan (identity)", { planSteps: 9 })).map(({ step }) => step), [{ step: 2, of: 9, prs: [FIRST_STEP_PR], counted: true }], "the step it names, marked as counted by the board");
  assert.deepEqual(nextStepRuns(mergedPartial("the identity work", { planSteps: 9, steps: [{ step: 1, of: 9, prs: [SECOND_STEP_PR] }] })).map(({ step }) => step), [{ step: 2, of: 9, prs: [FIRST_STEP_PR], counted: true }], "no step named: the one after the last recorded");
  assert.deepEqual(nextStepRuns(mergedPartial("the identity work", { planSteps: 0 })), [], "a plan with no numbered steps stops");
  assert.deepEqual(nextStepRuns(mergedPartial("the identity work", { planSteps: 1 })), [], "a one-step plan has no step after its first");
  const [queued] = queueNextStep(mergedPartial("step 2 of the plan", { planSteps: 9 }), "A", { step: { step: 2, of: 9, prs: [FIRST_STEP_PR], counted: true }, now: 50 }).entries;
  assert.deepEqual([queued.steps, queued.planSteps], [[{ step: 2, of: 9, prs: [FIRST_STEP_PR], counted: true }], 9], "the next step's run keeps the count and records the step as counted");
  const startingSession = markStarting({ ...emptyQueue(1), entries: [{ ...queued, session: "s-2" }] }, "A", { now: 51 });
  const runningSession = markRunning(startingSession, "A", { workspace: "w1", pane: "w1:p1" });
  const asked = finish(runningSession, "A", { outcome: { kind: "draft-pr", prs: [{ repo: "agent-org", url: SECOND_STEP_PR }], partial: "step 3 of 9" }, now: 52 });
  assert.equal(approve(asked, "A", 60).entries[0].planSteps, 9, "a review round carries it");
});

test("A11-173: the plan's step count is wanted by a merged partial run that gives no total, once, and 0 is a count", () => {
  assert.deepEqual(planStepsUnread(mergedPartial("step 2 of the plan")).map((entry) => entry.ticket.key), ["A"]);
  assert.deepEqual(planStepsUnread(mergedPartial("the identity work")).map((entry) => entry.ticket.key), ["A"]);
  assert.deepEqual(planStepsUnread(mergedPartial("step 2 of 9")), [], "the declaration gives the total");
  assert.deepEqual(planStepsUnread(mergedPartial("the work", { steps: [{ step: 1, of: 9, prs: [] }] })), [], "the record gives it");
  assert.deepEqual(planStepsUnread(mergedPartial("the work", { planSteps: 0 })), [], "already counted, even as 0");
  assert.deepEqual(planStepsUnread(mergedPartial("the work", { partial: undefined })), [], "no declaration");
  assert.deepEqual(planStepsUnread(mergedPartial("the work", { pullStates: { [FIRST_STEP_PR]: "open" } })), [], "a pull request still open");
  assert.deepEqual(planStepsUnread(mergedPartial("the work", { trackerState: "completed" })), [], "a settled ticket");
  assert.equal(recordPlanSteps(mergedPartial("the work"), "A", 0).entries[0].planSteps, 0);
  assert.equal(recordPlanSteps(queuedA(), "A", 9).entries[0].planSteps, undefined, "recorded on a finished run only");
});

const AFTER_MERGE_TICKET = { ...ticket("A"), description: "## Done-when\n\n### Before merge\n\n- a test\n\n### After merge (who runs it)\n\n- the laptop run. The chairman, after merge." };

/**
 * Ticket A, whose description has an After-merge line, ended on a ready pull request that merged.
 * @param over the entry's own fields, set over run A's entry
 */
const mergedWithChecks = (over: Partial<Queue["entries"][number]> = {}): Queue => {
  const enqueued = enqueue(emptyQueue(1), [AFTER_MERGE_TICKET], { choice, now: 0 });
  const starting = markStarting(enqueued, "A", { now: 1 });
  const queue = finish(markRunning(starting, "A", { workspace: "w1", pane: "w1:p1" }), "A", { outcome: { kind: "ready-pr", prs: [{ repo: "agent-org", url: FIRST_STEP_PR }] }, now: 9 });
  return { ...recordPullStates(queue, new Map([["A", { [FIRST_STEP_PR]: "merged" as const }]])), entries: recordPullStates(queue, new Map([["A", { [FIRST_STEP_PR]: "merged" as const }]])).entries.map((entry) => ({ ...entry, ...over })) };
};

test("A11-173: a Completed run whose pull requests merged is due its After-merge lines once, and a declared, unmerged, listed or line-less one is not", () => {
  const lines = [{ line: "the laptop run. The chairman, after merge.", owner: "The chairman" }];
  assert.deepEqual(afterMergeDue(mergedWithChecks()).map(({ entry, lines: due }) => [entry.ticket.key, due]), [["A", lines]]);
  const recorded = recordAfterMerge(mergedWithChecks(), "A", lines);
  assert.deepEqual(recorded.entries[0].afterMerge, lines);
  assert.deepEqual(afterMergeDue(recorded), [], "recorded once, never again");
  assert.deepEqual(afterMergeDue(mergedWithChecks({ partial: "step 1 of 3" })), [], "a partial run is not Completed");
  assert.deepEqual(afterMergeDue(mergedWithChecks({ pullStates: { [FIRST_STEP_PR]: "open" } })), [], "the pull request is still open");
  const withoutLine = mergedWithChecks({ ticket: ticket("A") });
  assert.deepEqual(afterMergeDue(withoutLine), [], "a ticket with no After-merge line");
  assert.deepEqual(afterMergeDue(mergedWithChecks({ trackerState: "completed" })).map(({ entry }) => entry.ticket.key), ["A"], "a ticket the tracker closed on Closes is listed too");
  assert.deepEqual(afterMergeUnposted(recorded).map((entry) => entry.ticket.key), ["A"], "listed and not yet posted");
  const posted = markAfterMergePosted(recorded, "A");
  assert.deepEqual(afterMergeUnposted(posted), [], "marked posted: not posted again");
  assert.deepEqual(afterMergeUnposted(markAfterMergeUnposted(posted, "A")).map((entry) => entry.ticket.key), ["A"], "unmarked after a failed post: tried again");
  assert.deepEqual(afterMergeUnposted(mergedWithChecks()), [], "nothing is posted that was never listed");
  const carried = talkRound(posted.entries[0], 70);
  assert.deepEqual([carried.afterMerge, carried.afterMergePosted], [lines, true], "a talk session opened on the run keeps what was listed and posted, so it is not posted again");
  const enqueued = enqueue(emptyQueue(1), [AFTER_MERGE_TICKET], { choice, now: 0 });
  const starting = markStarting(enqueued, "A", { now: 1 });
  const done = finish(markRunning(starting, "A", { workspace: "w1", pane: "w1:p1" }), "A", { outcome: { kind: "done", reason: "r", evidence: ["e"] }, now: 9 });
  assert.equal(runStatus(done.entries[0]), "completed");
  assert.deepEqual(afterMergeDue(done), [], "a done with no merged pull request verified every Done-when item: nothing is left to list");
});

const NOTHING_TO_BUILD = "## Done-when\n\n### After merge (who runs it)\n\n* the board's read. An agent.";

/**
 * Ticket A, with one After-merge line, ended with `outcome` and no pull request, then changed by `over`.
 * @param outcome how the run ended
 * @param over the entry's own fields, set over run A's entry
 */
const endedWithNoPull = (outcome: Outcome, over: Partial<Queue["entries"][number]> = {}): Queue => {
  const starting = markStarting(enqueue(emptyQueue(1), [{ ...ticket("A"), description: NOTHING_TO_BUILD }], { choice, now: 0 }), "A", { now: 1 });
  const queue = finish(markRunning(starting, "A", { workspace: "w1", pane: "w1:p1" }), "A", { outcome, now: 9 });
  return { ...queue, entries: queue.entries.map((entry) => ({ ...entry, ...over })) };
};

test("HEY-385: a run with no pull request that says only its After-merge lines are left is due them, and any other is not", () => {
  const unsaid: Outcome = { kind: "checked", reason: "r", finished: false, left: "the After-merge line", who: "the board" };
  const left: Outcome = { ...unsaid, onlyAfterMerge: true };
  const dueKeys = (queue: Queue) => afterMergeDue(queue).map(({ entry }) => entry.ticket.key);
  assert.deepEqual(afterMergeDue(endedWithNoPull(left)).map(({ lines }) => lines.map(({ line }) => line)), [["the board's read. An agent."]]);
  assert.deepEqual(dueKeys(endedWithNoPull(left, { trackerState: "completed" })), ["A"], "a ticket a person closed is listed too");
  const notDue: [string, Queue][] = [
    ["work left that the run did not say is the lines alone", endedWithNoPull(unsaid)],
    ["a finished one is superseded", endedWithNoPull({ kind: "checked", reason: "r", finished: true })],
    ["a done verified every line", endedWithNoPull({ kind: "done", reason: "r", evidence: ["e"] })],
    ["a canceled ticket", endedWithNoPull(left, { trackerState: "canceled" })],
    ["a duplicate ticket", endedWithNoPull(left, { trackerState: "duplicate" })],
    ["a run handed back", endedWithNoPull(left, { handedBack: { at: 9, reason: "r" } as never })],
    ["a declared part", endedWithNoPull(left, { partial: "step 1 of 2" })],
    ["a pull request the run opened", endedWithNoPull(left, { opened: [{ repo: "agent-org", url: FIRST_STEP_PR }] })],
  ];
  for (const [why, queue] of notDue) assert.deepEqual(dueKeys(queue), [], why);
});

const DAY_MS = 24 * 60 * 60 * 1000;

/** The keys of the runs of `queue` that are due their After-merge lines. */
const dueKeysOf = (queue: Queue): string[] => afterMergeDue(queue).map(({ entry }) => entry.ticket.key);

test("HEY-549: the first pass marks the old due runs and only those; a run that merges after it is listed, and a second pass marks nothing", () => {
  const old = mergedWithChecks();
  assert.deepEqual(dueKeysOf(passOverOldAfterMerge(old, 9 + DAY_MS)), ["A"], "a day old is listed");
  const passed = passOverOldAfterMerge(old, 10 + DAY_MS);
  assert.deepEqual([dueKeysOf(passed), passed.entries[0].afterMergePassedOver, passed.afterMergeReadFrom], [[], true, 10 + DAY_MS]);
  const timeless = mergedWithChecks({ finishedAt: undefined });
  assert.deepEqual(dueKeysOf(passOverOldAfterMerge(timeless, 10)), [], "a run with no time is old");
  const unmerged = passOverOldAfterMerge(mergedWithChecks({ pullStates: { [FIRST_STEP_PR]: "open" } }), 10 + DAY_MS);
  const later = { ...unmerged, entries: unmerged.entries.map((entry) => ({ ...entry, pullStates: { [FIRST_STEP_PR]: "merged" as const } })) };
  assert.deepEqual([unmerged.entries[0].afterMergePassedOver, dueKeysOf(later)], [undefined, ["A"]]);
  assert.equal(passOverOldAfterMerge(later, 100 * DAY_MS), later, "a second pass is the same queue");
  assert.equal(talkRound(passed.entries[0], 70).afterMergePassedOver, true, "a talk session on the run does not list it");
  assert.equal(queueAsRead(passed, 1).afterMergeReadFrom, 10 + DAY_MS, "a saved queue keeps the time");
});
