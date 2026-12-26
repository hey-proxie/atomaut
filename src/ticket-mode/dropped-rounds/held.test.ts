// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- queues built with the board's own transitions, a fake tracker and a state directory of the test's own
/** HEY-348: a change of the Decisions the board could start no round for queued nothing, so its pull request merged and nothing said the decision was not met. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { syncBoardFiling } from "../board-filing/sweep.ts";
import { SOURCES, syncBoardSignals } from "../board-signals/sweep.ts";
import { loadSignals } from "../board-signals/store.ts";
import { finishedWith, ticketOf } from "../pull-reading/kept-pulls-fixture.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { syncPullMerges } from "../pull-merges/sweep.ts";
import { decisionsRound } from "../queue/queue-decisions.ts";
import { dismiss, enqueue, find, replace, type Entry, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { queueNextStep } from "../queue/queue-next-step.ts";
import { rechoose } from "../queue/queue-rechoose.ts";
import { settleRoundPulls } from "../queue/queue-round-pulls.ts";
import { feedbackRound, recordPullStates } from "../queue/queue-transitions.ts";
import { logEvent } from "../queue/run-log.ts";
import type { RoundCause } from "../queue/run-log.types.ts";
import { talk } from "../queue/talk.ts";
import { droppedRoundSignals } from "./detect.ts";
import type { StateOnlyRound } from "./detect.types.ts";

const KEY = "HEY-299";
const PULL = "https://github.com/hey-proxie/atomaut/pull/2603";
const OTHER = "https://github.com/hey-proxie/plugin/pull/7";
const DECISION = "Do not merge #2603 as it stands";
const at = (time: string): number => Date.parse(`2026-12-22T${time}Z`);
const FINISHED = at("23:00:00");
const HELD = at("23:27:00");
const MERGED = at("23:40:04");
const LATER = at("23:50:00");

const PARKED: Partial<Entry> = { workspace: "w1", pane: "w1:p1" };
const DRAFTS: Partial<Entry> = { outcome: { kind: "draft-pr", prs: [{ repo: "atomaut", url: PULL }] } };

/** A run `over` leaves unable to start a round, for the reason `why`, is one item once its pull request merges, and none before. */
function assertListedOnce(over: Partial<Entry>, why: string): void {
  assert.deepEqual(signalsOf(held(over)), [], "nothing before the merge");
  const [item, ...rest] = mergedSignals(held(over));
  assert.deepEqual(rest, []);
  assert.deepEqual([item.kind, item.key, item.since, item.target], ["round-not-done", KEY, MERGED, `${PULL} decisions 2026-12-22T23:40:04.000Z`]);
  assert.equal(item.reason, `${KEY}: no round could start for a change of its Decisions (${why}), and hey-proxie/atomaut #2603 merged, so what was asked is not done: "${DECISION}". The whole text is in ${KEY}'s Decisions: ${PULL}`);
}

/** HEY-299 finished on `urls`, changed by `over`, then given a decision it can start no round for. */
function held(over: Partial<Entry> = PARKED, urls: readonly string[] = [PULL]): Queue {
  const finished = finishedWith(KEY, { kind: "ready-pr", prs: urls.map((url) => ({ repo: url.split("/", 5)[4] ?? "", url })) }, { at: FINISHED });
  return decisionsRound(replace(finished, KEY, (entry) => ({ ...entry, workspace: undefined, pane: undefined, ...over })), KEY, { added: [DECISION], now: HELD });
}

const merge = (queue: Queue, url = PULL, when = MERGED): Queue => recordPullStates(queue, new Map([[KEY, { ...find(queue, KEY)?.pullStates, [url]: "merged" as const }]]), when);
const signalsOf = (queue: Queue, now = LATER) => droppedRoundSignals(queue.runLog ?? {}, now, queue.entries);
const mergedSignals = (...mergeArguments: Parameters<typeof merge>) => signalsOf(merge(...mergeArguments));
const roundLogged = (queue: Queue, cause: RoundCause): Queue => logEvent(queue, KEY, { at: HELD + 1, body: { kind: "round", cause, reason: null } });

test("HEY-348: a decision held on a parked run, and one held on a run that ended on drafts, is one item once the pull request merges", () => {
  assertListedOnce(PARKED, `${KEY}'s workspace is open`);
  assertListedOnce(DRAFTS, `${KEY}'s pull requests are drafts a person approves`);
});

test("HEY-348: the item stays after the run is dismissed, and after a next step is queued", () => {
  const dismissed = dismiss(merge(held()), KEY, LATER);
  assert.equal(signalsOf(dismissed).length, 1);
  const next = queueNextStep(merge(held(DRAFTS)), KEY, { step: { step: 1, of: 2, prs: [PULL] }, now: LATER });
  assert.equal(find(next, KEY)?.phase, "queued");
  assert.equal(signalsOf(next).length, 1);
});

test("HEY-348: a run dismissed while its pull request is open leaves its held decision listed, and queueing the ticket again takes it off", () => {
  const gone = dismiss(held(DRAFTS), KEY, LATER);
  const [item, ...rest] = signalsOf(gone);
  assert.deepEqual(rest, []);
  assert.deepEqual([item.kind, item.since, item.target], ["round-not-done", LATER, `${PULL} decisions 2026-12-22T23:50:00.000Z`]);
  assert.match(item.reason, new RegExp(`and its run was dismissed while hey-proxie/atomaut #2603 was open, so what was asked is not done: "${DECISION}"`));
  const queued = enqueue(gone, [ticketOf(KEY)], { choice: { model: "sonnet", effort: "high" }, now: LATER + 1 });
  assert.deepEqual(signalsOf(queued), []);
});

test("HEY-348: a dismissal lists nothing when the pull request had closed, or the tracker had settled the ticket", () => {
  const closed = recordPullStates(held(DRAFTS), new Map([[KEY, { [PULL]: "closed" as const }]]), MERGED);
  assert.deepEqual(signalsOf(dismiss(closed, KEY, LATER)), []);
  const canceled = dismiss(held({ ...DRAFTS, trackerState: "canceled" }), KEY, LATER);
  assert.deepEqual(signalsOf(canceled), []);
});

test("HEY-348: a next step queued before any merge leaves nothing to list: its worker reads the ticket as it is", () => {
  const next = queueNextStep(held(DRAFTS), KEY, { step: { step: 1, of: 2, prs: [PULL] }, now: HELD + 1 });
  assert.deepEqual(signalsOf(logEvent(next, KEY, { at: MERGED, body: { kind: "merged", url: PULL } })), []);
});

test("HEY-348: a ticket queued anew before any merge leaves nothing to list", () => {
  const again = enqueue(dismiss(held(DRAFTS), KEY, HELD + 1), [ticketOf(KEY)], { choice: { model: "sonnet", effort: "high" }, now: HELD + 2 });
  assert.equal(again.runLog?.[KEY]?.at(-1)?.kind, "queued");
  assert.deepEqual(signalsOf(logEvent(again, KEY, { at: MERGED, body: { kind: "merged", url: PULL } })), []);
});

test("HEY-348: a model change stored on a finished run queues no worker, so it hides nothing", () => {
  const { queue } = rechoose(held(), { key: KEY, choice: { model: "opus", effort: "max" }, now: HELD + 1 });
  assert.equal(queue.runLog?.[KEY]?.at(-1)?.kind, "requeued");
  assert.equal(mergedSignals(queue).length, 1);
});

test("HEY-348: nothing is listed when the decision was taken back, a worker's round followed, or the pull request only closed", () => {
  const cleared = logEvent(held(), KEY, { at: HELD + 1, body: { kind: "decision-held", step: "cleared" } });
  assert.deepEqual(mergedSignals(cleared), []);
  for (const cause of ["asked", "approved", "feedback"] as const) {
    const logged = roundLogged(held(), cause);
    assert.deepEqual(mergedSignals(logged), [], cause);
  }
  const closed = recordPullStates(held(), new Map([[KEY, { [PULL]: "closed" as const }]]), MERGED);
  assert.deepEqual(signalsOf(closed), []);
});

test("HEY-348: a talk session, a re-review or a planner's round between the change and the merge does not hide it", () => {
  for (const cause of ["talk", "rereview", "standoff-planner", "cap-planner", "cycle-planner"] as const) {
    const logged = roundLogged(held(), cause);
    assert.equal(mergedSignals(logged).length, 1, cause);
  }
});

test("HEY-348: a run that still has the mark has another pull request to get its round on; when that one merges too there is one item, dated by the last merge", () => {
  const first = merge(held(PARKED, [PULL, OTHER]));
  assert.deepEqual(signalsOf(first), []);
  const [item, ...rest] = mergedSignals(first, OTHER, LATER);
  assert.deepEqual(rest, []);
  assert.deepEqual([item.since, item.target], [LATER, `${OTHER} decisions 2026-12-22T23:50:00.000Z`]);
  const week = 7 * 24 * 60 * 60 * 1000;
  assert.equal(signalsOf(merge(first, OTHER, LATER), MERGED + week).length, 1, "the window counts from the last merge");
  assert.equal(signalsOf(merge(first, OTHER, LATER), LATER + week).length, 0);
});

test("HEY-348: the board lists it until the filing pass has filed its ticket", async () => {
  const stateDirectory = temporaryDirectory("held-decisions-");
  const tracker = createFakeTracker([]);
  tracker.setFiling({ teams: ["HEY"], labels: { HEY: ["Ticket mode"] } });
  const queue = merge(held());
  const clock = { ms: LATER };
  const context = { source: tracker, store: { get: () => queue }, settings: { stateDir: stateDirectory, filing: { afterHours: 6, dailyCap: 10 } }, now: () => clock.ms } as unknown as PoolContext;
  const source = SOURCES.filter(({ name }) => name === "dropped rounds");
  await syncBoardSignals(context, source);
  assert.deepEqual(loadSignals(stateDirectory).map(({ kind }) => kind), ["round-not-done"]);
  await syncBoardFiling(context, () => {});
  clock.ms += 7 * 60 * 60 * 1000;
  await syncBoardFiling(context, () => {});
  assert.match(tracker.ticketOf("FAKE-1")?.description ?? "", new RegExp(String.raw`${DECISION}[\s\S]*Detector target: round-not-done ${PULL} decisions`));
  await syncBoardSignals(context, source);
  assert.deepEqual(loadSignals(stateDirectory), []);
});

test("HEY-348: a talk session on a run that can still get its round on another pull request lists nothing", () => {
  const first = merge(held(PARKED, [PULL, OTHER]));
  const talking = talk(replace(first, KEY, (entry) => ({ ...entry, workspace: undefined, pane: undefined })), KEY, LATER);
  assert.equal(find(talking, KEY)?.talk, true);
  assert.deepEqual(signalsOf(talking), []);
});

/** A round `feedbackRound` queues on a run that holds a decision, of the `kind` given, is dropped by a merge before it starts: one item that names the decision. */
function assertDroppedRoundNamesDecision(kind: StateOnlyRound): void {
  const watched = replace(held(), KEY, (entry) => ({ ...entry, workspace: undefined, pane: undefined, watched: true }));
  const queued = feedbackRound(watched, KEY, { feedback: "the gate is red", now: HELD + 1, options: kind });
  const [item, ...rest] = signalsOf(settleRoundPulls(queued, KEY, { states: { [PULL]: "merged" }, now: MERGED }));
  assert.deepEqual(rest, []);
  assert.match(item.reason, new RegExp(`the decisions round was dropped .*"${DECISION}"`));
}

test("HEY-348: a round queued after a held decision and dropped before it started names the decision, a checks round's too", () => {
  assertDroppedRoundNamesDecision({ stateOnly: true });
  assertDroppedRoundNamesDecision({ stateOnly: false });
});

/** The run of `held()` once its workspace is closed, which is what lets it be dismissed. */
const unparked = (): Queue => replace(held(), KEY, (entry) => ({ ...entry, workspace: undefined, pane: undefined }));

test("HEY-379: a decision held on a parked run that is dismissed before its pull request merges is one item, and recording the merge on the board changes nothing", () => {
  const gone = dismiss(unparked(), KEY, LATER);
  assert.equal(find(gone, KEY), undefined);
  const listed = signalsOf(gone);
  assert.equal(listed.length, 1, "listed at the dismissal");
  const [item] = listed;
  assert.deepEqual([item.kind, item.key, item.since, item.target], ["round-not-done", KEY, LATER, `${PULL} decisions 2026-12-22T23:50:00.000Z`]);
  assert.match(item.reason, new RegExp(String.raw`\(${KEY}'s workspace is open\), and its run was dismissed while hey-proxie/atomaut #2603 was open, so what was asked is not done: "${DECISION}"`));
  const merged = merge(gone, PULL, LATER + 1);
  assert.deepEqual(merged.runLog, gone.runLog);
  assert.deepEqual(signalsOf(merged, LATER + 2), listed);
});

test("HEY-379: a run dismissed while the code host is being asked about its pull request keeps the item as the dismissal listed it, when the answer is that it merged", async () => {
  let queue = unparked();
  let listed: ReturnType<typeof signalsOf> = [];
  const codeHost = createFakeCodeHost();
  codeHost.readPullMerge = async () => {
    queue = dismiss(queue, KEY, LATER);
    listed = signalsOf(queue);
    return { state: "merged", mergedAt: null, mergeCommit: null, closedAt: null };
  };
  const store = { get: () => queue, set: (next: Queue) => { queue = next; } };
  const stateDirectory = temporaryDirectory("held-decisions-");
  await syncPullMerges({ store, codeHost, now: () => LATER + 1, settings: { stateDir: stateDirectory, worktreeRoot: stateDirectory }, deps: {} } as unknown as PoolContext);
  assert.equal(queue.runLog?.[KEY]?.at(-1)?.kind, "merged");
  assert.equal(listed.length, 1);
  assert.deepEqual(signalsOf(queue), listed);
});
