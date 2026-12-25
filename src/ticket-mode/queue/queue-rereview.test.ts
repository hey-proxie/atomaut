// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- queues built with the board's own transitions
import { test } from "node:test";
import assert from "node:assert/strict";
import { finishedWith, ticketOf } from "../pull-reading/kept-pulls-fixture.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { enqueue, find, replace, type Entry, type Queue } from "./queue-entries-and-outcomes.ts";
import { bodyAnswersBlock, countRereview, rereviewAtCap, canRereview, canRereviewDecision } from "./queue-rereview.ts";
import { markRunning, markStarting, MAX_FEEDBACK_ROUNDS } from "./queue-transitions.ts";

const KEY = "A11-253";
const URL = "https://github.com/a11ign/a11ign.github.io/pull/3";
const PRS = [{ repo: "a11ign.github.io", url: URL }];
/** When the run ended, when its agent went idle, when the block was posted, and the sweeps after it. */
const ENDED = 1_000;
const IDLE = 1_500;
const BLOCK = { at: 2_000 };
const NOW = 3_000;
const LATER = 4_000;
const SLOTS = 3;
const LINES = [{ kind: "added", text: "Closes A11-253" }] as const;

/**
 * `KEY` queued, starting, or running with `more` set on it.
 * @param phase where the run stands
 * @param more the entry fields to set on it
 */
function live(phase: "queued" | "starting" | "running", more: Partial<Entry> = {}): Entry {
  const queued = enqueue(emptyQueue(SLOTS), [ticketOf(KEY)], { choice: { model: "sonnet", effort: "high" }, now: 0 });
  const moved = phase === "queued" ? queued : (phase === "starting" ? markStarting(queued, KEY, { now: 1 }) : markRunning(markStarting(queued, KEY, { now: 1 }), KEY, { workspace: "w1", pane: "w1:p1" }));
  return { ...find(moved, KEY)!, review: PRS, ...more };
}

const entryOf = (queue: Queue): Entry => find(queue, KEY)!;
const queueOf = (entry: Entry): Queue => ({ ...emptyQueue(SLOTS), entries: [entry] });
/** The run `KEY` is once it is finished on `outcome`, with `more` set on it. */
const finishedRun = (outcome: Parameters<typeof finishedWith>[1], more: Partial<Entry> = {}): Entry => entryOf(finished(outcome, more));

/**
 * `KEY` finished on `outcome` at `ENDED`, holding `PRS` as the round it answered, with `more` set on it.
 * @param outcome the outcome the run finished on
 * @param more the entry fields to set on it
 */
function finished(outcome: Parameters<typeof finishedWith>[1], more: Partial<Entry> = {}): Queue {
  return replace(finishedWith(KEY, outcome, { at: ENDED }), KEY, (entry) => ({ ...entry, review: PRS, ...more }));
}

test("A11-274: a re-review waits only for a worker that is working: a finished run in any outcome, and a running one on a dialog or idle on a working note, are admitted", () => {
  assert.equal(canRereview(finishedRun({ kind: "no-outcome" })), true, "stopped without an outcome");
  assert.equal(canRereview(finishedRun({ kind: "needs-human", reason: "which word?" })), true, "parked on a question");
  assert.equal(canRereview(finishedRun({ kind: "ready-pr", prs: PRS })), true, "finished on its pull request, as A11-235 had it");
  assert.equal(canRereview(finishedRun({ kind: "crashed", reason: "gone" })), true);
  assert.equal(canRereview(live("running", { waiting: true })), true, "waiting in its terminal");
  assert.equal(canRereview(live("running", { working: { reason: "step 2", at: ENDED, idleSince: IDLE } })), true, "idle on a working note");
  assert.equal(canRereview(live("running", { working: { reason: "step 2", at: ENDED, idleSince: IDLE, stalled: true } })), true, "stalled on it");
});

test("A11-274: a queued or starting run, and a running one last seen working, wait for a sweep that finds the worker stopped", () => {
  assert.equal(canRereview(live("queued")), false);
  assert.equal(canRereview(live("starting")), false);
  assert.equal(canRereview(live("running")), false, "no note and no dialog: its agent is at work");
  assert.equal(canRereview(live("running", { waiting: false, working: { reason: "step 2", at: ENDED } })), false, "a note whose idle clock a working status cleared");
});

test("A11-274: a run handed back with no round left is not re-reviewed, and one handed back that a person gave rounds again is", () => {
  const handed = finishedRun({ kind: "no-outcome" }, { handedBack: "keeps getting feedback", rounds: MAX_FEEDBACK_ROUNDS });
  assert.equal(canRereview(handed), false);
  assert.equal(canRereview({ ...handed, rounds: 0 }), true);
});

test("A11-343 kept: a run the planner set waiting on another ticket is not re-reviewed, whatever its state", () => {
  const waitingOn = { key: "A11-1", reason: "its pull request lands first", since: ENDED };
  assert.equal(canRereview(finishedRun({ kind: "no-outcome" }, { waitingOnTicket: waitingOn })), false);
  assert.equal(canRereview(live("running", { waiting: true, waitingOnTicket: waitingOn })), false);
});

test("A11-274: a running run with no round left waits for its end, where it is handed back, rather than being handed back while it runs", () => {
  assert.equal(canRereview(live("running", { waiting: true, rounds: MAX_FEEDBACK_ROUNDS })), false);
  assert.equal(canRereview(live("running", { waiting: true, rounds: MAX_FEEDBACK_ROUNDS - 1 })), true);
});

test("A11-274: for a run the block gives no worker round, every body change since the look answers it, whatever its finishedAt; a watched run keeps A11-235's rule", () => {
  const parked = finishedRun({ kind: "no-outcome" }, { workspace: "w1" });
  assert.deepEqual(bodyAnswersBlock(parked, BLOCK, LINES), LINES, "it ended before the block, and no round is coming");
  assert.deepEqual(bodyAnswersBlock(live("running", { waiting: true }), BLOCK, LINES), LINES);
  assert.deepEqual(bodyAnswersBlock(undefined, BLOCK, LINES), LINES, "no run holds the pull request");
  const watched = finishedRun({ kind: "ready-pr", prs: PRS });
  assert.deepEqual(bodyAnswersBlock(watched, BLOCK, LINES), [], "its round for the block has not ended yet");
  assert.deepEqual(bodyAnswersBlock({ ...watched, finishedAt: NOW }, BLOCK, LINES), LINES, "and once it has, the edit answers it");
});

test("A11-274: a running round queued since the block is the round that answers it, so A11-235's rule holds through it; a round queued before the block does not answer it", () => {
  assert.deepEqual(bodyAnswersBlock(live("running", { waiting: true, queuedAt: NOW }), BLOCK, LINES), [], "the block's own round is still under way");
  assert.deepEqual(bodyAnswersBlock(live("running", { waiting: true, queuedAt: ENDED }), BLOCK, LINES), LINES, "a round that began before the block");
  assert.deepEqual(bodyAnswersBlock(live("running", { waiting: true, queuedAt: NOW, review: undefined }), BLOCK, LINES), LINES, "a first run holds no round");
});

test("A11-274: a re-review counts one round on any run it admits, and none on a run whose worker is working", () => {
  const stopped = countRereview(finished({ kind: "no-outcome" }, { rounds: 1 }), KEY, { now: NOW, answered: "the block was answered by editing the description" });
  assert.equal(entryOf(stopped).rounds, 2);
  const waitingRun = queueOf(live("running", { waiting: true }));
  assert.equal(entryOf(countRereview(waitingRun, KEY, { now: NOW })).rounds, 1, "waiting in its terminal");
  const working = queueOf(live("running"));
  assert.equal(countRereview(working, KEY, { now: NOW }), working, "left alone");
});

test("A11-274: a finished run with no round left is handed back once, whatever outcome it stopped on, and a running one is not, since its end would drop the hand-back", () => {
  const capped = finished({ kind: "no-outcome" }, { rounds: MAX_FEEDBACK_ROUNDS });
  const handed = rereviewAtCap(capped, KEY, { answered: "the block was answered by editing the description", now: NOW });
  assert.match(entryOf(handed).handedBack ?? "", /^The pull requests keep getting feedback: the board answered 3 rounds on its own and stopped\./);
  assert.equal(rereviewAtCap(handed, KEY, { answered: "again", now: LATER }), handed, "once");
  const waiting = queueOf(live("running", { waiting: true, rounds: MAX_FEEDBACK_ROUNDS }));
  assert.equal(rereviewAtCap(waiting, KEY, { answered: "answered", now: NOW }), waiting);
});

test("HEY-100: a person's answer is reviewed for any run whose worker is not working, with no round left and handed back, unless it waits on a ticket", () => {
  const spent = { rounds: MAX_FEEDBACK_ROUNDS, handedBack: "the reviewer asks for a decision" };
  assert.equal(canRereviewDecision(finishedRun({ kind: "ready-pr", prs: PRS }, spent)), true);
  assert.equal(canRereviewDecision(live("running", { waiting: true, ...spent })), true);
  assert.equal(canRereviewDecision(live("running", { working: { reason: "step 2", at: ENDED, idleSince: IDLE }, ...spent })), true);
  assert.equal(canRereviewDecision(live("running")), false, "a worker at work");
  assert.equal(canRereviewDecision(live("queued")), false);
  assert.equal(canRereviewDecision(live("starting")), false);
  assert.equal(canRereviewDecision(finishedRun({ kind: "ready-pr", prs: PRS }, { waitingOnTicket: { key: "A11-9", reason: "it blocks this one", since: ENDED } })), false);
});
