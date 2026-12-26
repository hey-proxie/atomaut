// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- queues built with the board's own transitions, and a pool over a fake git, herdr and clock
/**
 * module: HEY-136 -- every Needs-you card says which item of the escalation list it is, or that it is off the list. The board's own stops (the feedback cap, a stuck pull request, a failed blocker merge, a dialog) wrote bare
 * text, so a card the board raised itself named no item.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { promptNote, reasonOf } from "../board-view/run-reason.ts";
import { isStaleBlockNote, staleBlockNote } from "../board-view/stale-block.ts";
import { decisionVerdictNote, isDecisionVerdictNote } from "../decisions/decision-verdict.ts";
import { boardStopReason, ESCALATION_ITEMS, OFF_LIST_PREFIX } from "../decisions/escalation.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { parseOutcome } from "../pool-settle/pool-outcome.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { recordDecisionVerdict } from "../queue/queue-decision-verdict.ts";
import { enqueue, find, type Entry, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { MAX_ROUNDS_PER_FINDING, countedFindings } from "../queue/queue-finding-rounds.ts";
import { recordStaleBlock } from "../queue/queue-pull-heads.ts";
import { rereviewAtCap } from "../queue/queue-rereview.ts";
import { recordReviewerRefusal } from "../queue/queue-reviewer-refusal.ts";
import { checkRound, feedbackRound, finish, markRunning, markStarting, MAX_FEEDBACK_ROUNDS, observe } from "../queue/queue-transitions.ts";
import { logOf } from "../queue/run-log.ts";
import { ticketOf } from "../pull-reading/kept-pulls-fixture.ts";

const KEY = "NBF-1";
const URL = "https://github.com/a11ign/announcement-emulator/pull/32";
const PRS = [{ repo: "announcement-emulator", url: URL }];
const HEAD = "abcdef0123";
const ENDED = 1_000;
const NOW = 100 * 60_000;
const OFF = new RegExp(`^${OFF_LIST_PREFIX} `);

/** A queue holding `KEY` finished, its workspace closed, with `more` set on it. */
const finished = (more: Partial<Entry>): Queue => running({ phase: "finished", finishedAt: ENDED, workspace: undefined, pane: undefined, review: PRS, ...more });

/** `KEY` finished with no outcome and no round left, its pull request open. */
const capped = (): Queue => finished({ outcome: { kind: "no-outcome" }, rounds: MAX_FEEDBACK_ROUNDS });

/** `KEY` finished on a review and waiting on it, which the board watches, with `more` set on it. */
const reviewed = (more: Partial<Entry> = {}): Queue =>
  finished({ outcome: { kind: "reviewed", prs: PRS }, pullHeads: { [URL]: { head: HEAD, review: "changes-requested", approved: false, blockedSince: 0 } }, ...more });

/** A queue holding the one run `KEY`, running, with `more` set on it. */
function running(more: Partial<Entry> = {}): Queue {
  const queued = enqueue(emptyQueue(3), [ticketOf(KEY)], { choice: { model: "sonnet", effort: "high" }, now: 0 });
  const started = markRunning(markStarting(queued, KEY, { now: 1 }), KEY, { workspace: "w1", pane: "w1:p1" });
  return { ...started, entries: started.entries.map((entry) => ({ ...entry, ...more })) };
}

const entryOf = (queue: Queue): Entry => find(queue, KEY)!;

/** The reasons of the Needs-you events `queue` logged for `KEY`. */
const needsYou = (queue: Queue): string[] => logOf(queue, KEY).flatMap((event) => (event.kind === "needs-you" ? [event.reason] : []));

/** That `queue`'s card and its one Needs-you event both say the stop is off the list, followed by `words`. */
function assertOffList(queue: Queue, words: RegExp): void {
  const { line } = reasonOf(entryOf(queue));
  assert.match(String(line), OFF);
  assert.match(String(line), words);
  const [logged = "", ...more] = needsYou(queue);
  assert.deepEqual(more, [], "one card");
  assert.match(logged, OFF);
  assert.match(logged, words);
}

test("boardStopReason puts a bare reason off the list, leaves a named one, and applying it twice is applying it once", () => {
  assert.equal(boardStopReason("the board stopped"), "Off the escalation list: the board stopped");
  for (const named of [`${OFF_LIST_PREFIX} x`, ...ESCALATION_ITEMS.map(({ label }) => `${label} — x`)]) assert.equal(boardStopReason(named), named);
  assert.equal(boardStopReason(boardStopReason("the board stopped")), boardStopReason("the board stopped"));
});

test("the feedback cap on a run the board does not watch is off the list, on its card and in its log", () => {
  const handed = checkRound(capped(), KEY, { feedback: "test is red on abcdef0", now: NOW, heads: {} });
  assertOffList(handed, /keep getting feedback: the board answered 3 rounds/);
});

test("a finding that has had its rounds is off the list, on its card and in its log", () => {
  const body = "**Review of #32 at `abcdef0`: not convinced.**\n\nBlocker: the launcher is optional (`src/release.ts:16`).";
  let spent: Entry["findingRounds"] = undefined;
  for (let round = 0; round < MAX_ROUNDS_PER_FINDING; round += 1) spent = countedFindings(spent, [{ url: URL, body }]);
  const handed = feedbackRound(reviewed({ findingRounds: spent }), KEY, { feedback: "New review feedback", now: NOW, heads: undefined, options: { findings: [{ url: URL, body }] } });
  assertOffList(handed, /on the same finding/);
});

test("the rereview cap is off the list, on its card and in its log", () => {
  const handed = rereviewAtCap(capped(), KEY, { answered: "the block was answered by editing the description", now: NOW });
  assertOffList(handed, /keep getting feedback/);
});

test("a stale-block note is off the list on its card and in its log, and is still recognised as the board's own", () => {
  const stuck = reviewed({ blockAsked: { [URL]: HEAD } });
  const note = staleBlockNote(entryOf(stuck), NOW);
  assert.ok(note !== null);
  const noted = recordStaleBlock(stuck, KEY, { note, now: NOW });
  assertOffList(noted, /#32 has sat changes requested/);
  assert.equal(isStaleBlockNote(entryOf(noted).handedBack), true, "the stored note is unchanged, so the watch can clear it");
});

test("a reviewer's ask for a decision is under contradicts, not off the list", () => {
  const noted = recordDecisionVerdict(reviewed(), { key: KEY, note: decisionVerdictNote(URL, HEAD, "needs a decision: the plan's premise is false"), now: NOW });
  assert.match(reasonOf(entryOf(noted)).line ?? "", /^contradicts a recorded decision — The reviewer asks for a decision on /);
  assert.match(needsYou(noted)[0] ?? "", /^contradicts a recorded decision — The reviewer asks for a decision on /);
  assert.equal(isDecisionVerdictNote(entryOf(noted).handedBack), true);
});

test("a reviewer herdr would not start is off the list, on its card and in its log", () => {
  const refused = recordReviewerRefusal(reviewed(), KEY, { note: "herdr refused to start the reviewer twice", now: NOW });
  assertOffList(refused, /herdr refused to start the reviewer twice/);
});

test("a run waiting at a dialog is off the list, on its card and in its log", () => {
  const waiting = observe(running(), KEY, { status: "blocked", prompt: "Which database should the migration use?", now: NOW });
  assert.equal(promptNote(entryOf(waiting)), "Off the escalation list: Waiting on a person: Which database should the migration use?");
  assert.deepEqual(needsYou(waiting), ["Off the escalation list: Which database should the migration use?"]);
});

test("a talk session waiting on its person is no stop of the board's, and reads as written", () => {
  const waiting = observe(running({ talk: true }), KEY, { status: "blocked", prompt: "Which database?", now: NOW });
  assert.equal(promptNote(entryOf(waiting)), "Waiting on a person: Which database?");
  assert.deepEqual(needsYou(waiting), ["Which database?"]);
});

test("a long bare reason stays one short line in the log, its item first", () => {
  const handed = rereviewAtCap(capped(), KEY, { answered: "x".repeat(500), now: NOW });
  assert.equal(needsYou(handed)[0]?.length, 160);
  assert.match(needsYou(handed)[0] ?? "", OFF);
});

test("a run's own needs-human keeps the item it named, once, on its card and in its log", () => {
  const outcome = parseOutcome(JSON.stringify({ kind: "needs-human", reason: "post the note", escalation: "outward" }));
  assert.ok(outcome.kind === "needs-human");
  const ended = finish(running(), KEY, { outcome, now: NOW });
  assert.equal(reasonOf(entryOf(ended)).line, "outward-facing — post the note");
  assert.deepEqual(needsYou(ended), ["outward-facing — post the note"]);
});

test("a needs-human the board makes of its own is off the list on its card and in its log", () => {
  const ended = finish(running(), KEY, { outcome: { kind: "needs-human", reason: "the planner's round for a wait cycle: no decision" }, now: NOW });
  assertOffList(ended, /the planner's round for a wait cycle/);
});

test("the blocked merge-before-round stop is off the list, on its card and in its log", async () => {
  const base = { key: "NBF-2", repo: "agent-org", branch: "nbf-2", sha: "1".repeat(40) };
  const fixture = poolFixture({ keys: [KEY], clones: { "agent-org": "/repos/agent-org" } });
  const stacked: Partial<Entry> = { blockers: [], blockersReadAt: Date.now(), stackBase: base, feedback: "New review feedback", review: PRS, fallbacks: ["blocker-merge"] };
  fixture.store.set({ ...fixture.store.get(), entries: fixture.store.get().entries.map((entry) => ({ ...entry, ...stacked })) });
  const git = async (_cwd: string, arguments_: readonly string[]): Promise<string> => {
    if (arguments_[0] === "ls-remote") return `${"2".repeat(40)}\trefs/heads/${base.branch}\n`;
    throw new Error("could not read from remote repository");
  };
  await fixture.restart({ git }).tick();
  assertOffList(fixture.store.get(), /Merging NBF-2 into the branch/);
});

test("a ticket the tracker completed while its work was partial is a card off the list", () => {
  const early = entryOf(finished({ outcome: { kind: "ready-pr", prs: PRS, partial: "step 1 of 9" }, partial: "step 1 of 9", declared: { kind: "partial", remains: "step 1 of 9", urls: [URL] }, pullStates: { [URL]: "merged" }, trackerState: "completed", reopenFailure: "502" }));
  assert.match(reasonOf(early).line ?? "", /^Off the escalation list: Done in the tracker, but /);
});

test("a merged step that left no next step to queue is a card off the list, its label ahead of a lifted blocker too", () => {
  const merged: Partial<Entry> = { partial: "the docs", declared: { kind: "partial", remains: "the docs", urls: [URL] }, pullStates: { [URL]: "merged" } };
  const stalled = entryOf(finished({ outcome: { kind: "ready-pr", prs: PRS, partial: "the docs" }, ...merged }));
  assert.match(reasonOf(stalled).line ?? "", /^Off the escalation list: Partial merged: the docs\./);
  const asked = entryOf(finished({ outcome: { kind: "needs-human", reason: "reserved to the person — which colour?", escalation: "reserved" }, ...merged }));
  assert.match(reasonOf(asked).line ?? "", /^Off the escalation list: the blocker cleared: .*; Partial merged: the docs\./);
});

test("what a talk session asked keeps the item it named once the session is over, on its card and in its log", () => {
  const outcome = parseOutcome(JSON.stringify({ kind: "needs-human", reason: "post the note", escalation: "outward" }), { talk: true });
  assert.ok(outcome.kind === "needs-human");
  const ended = finish(running({ talk: true }), KEY, { outcome, now: NOW });
  assert.equal(reasonOf(entryOf(ended)).line, "outward-facing — post the note");
  assert.deepEqual(needsYou(ended), ["outward-facing — post the note"]);
});

test("a run's reason that starts with a new line is not named twice in its log", () => {
  const outcome = parseOutcome(JSON.stringify({ kind: "needs-human", reason: "\npost the note", escalation: "outward" }));
  assert.ok(outcome.kind === "needs-human");
  const finished = finish(running(), KEY, { outcome, now: NOW });
  assert.deepEqual(needsYou(finished), ["outward-facing —"]);
});

test("a merged partial run whose declaration could not be read is a card off the list", () => {
  const unread = entryOf(finished({ outcome: { kind: "ready-pr", prs: PRS, partial: "the docs" }, partial: "the docs", pullStates: { [URL]: "merged" }, declarationUnread: { since: NOW, why: "gh refused" } }));
  assert.match(reasonOf(unread).line ?? "", /^Off the escalation list: could not read what .*: gh refused$/);
});
