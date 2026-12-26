// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- the signals are built from fixed reviews and clocks; no case asks which GitHub account the host declares
import { test } from "node:test";
import assert from "node:assert/strict";
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { Review, ReviewState } from "../../plugins/contracts/code-host.types.ts";
import { ticketlessSignal } from "./detect.ts";

const MIN = 60_000;
const NOW = 1_764_950_000_000;
const URL = "https://github.com/a11ign/a11ign/pull/5755";
const HEAD = "abcdef1234567890";
const PUSHED = "0123456fedcba987";
const REVIEWER = "a11ign-reviewer[bot]";

/** A review by the reviewer in `state` at {@link HEAD}, posted `ago` ms before {@link NOW}; `by` names another `commit` or `author`. */
const review = (state: string, ago: number, by: Partial<Pick<Review, "commit" | "author">> = {}): Review => ({ author: REVIEWER, commit: HEAD, ...by, state, at: NOW - ago });

/** The pull request's state at `head` with `reviews`, its view carrying each review's body (`bodies`, in the order of `reviews`) as GitHub gives it. */
const stateOf = (reviews: readonly Review[], head = HEAD, bodies: readonly string[] = []): ReviewState => ({
  head, trust: "inside", reviews, settled: true,
  view: { reviews: reviews.map(({ commit, at }, index) => ({ body: bodies[index], commit: { oid: commit }, submittedAt: new Date(at).toISOString() })) },
});

/** Feedback at `head` with `failing` checks, the newest finished `ago` ms before {@link NOW}. */
const feedbackOf = (failing: readonly string[], ago: number, head = HEAD): PullFeedback =>
  ({ head, failing, failedAt: failing.length === 0 ? null : NOW - ago }) as unknown as PullFeedback;

const GREEN = feedbackOf([], 0);

test("A11-542: changes requested at the head for 21 minutes is listed, with the pull request, its author, the head and the review's first line", () => {
  const signal = ticketlessSignal({ url: URL, state: stateOf([review("CHANGES_REQUESTED", 21 * MIN)], HEAD, ["The sweep drops a file.\n\nMore detail."]), feedback: GREEN }, NOW);
  assert.deepEqual(signal, {
    kind: "ticketless-pull", key: null, since: NOW - 21 * MIN, target: URL,
    reason: `a11ign/a11ign #5755 (no ticket holds it): changes requested by ${REVIEWER} at abcdef1: "The sweep drops a file."`,
    act: `no board action: a person answers the review on ${URL} (a wrong verdict: push or reply, and the reviewer looks again), or closes it if a scheduled workflow opens it again; or file a ticket for it so a run takes it`,
  });
});

test("A11-542: a review whose body the view does not carry still names its author, with no quote", () => {
  const signal = ticketlessSignal({ url: URL, state: stateOf([review("CHANGES_REQUESTED", 21 * MIN)]), feedback: GREEN }, NOW);
  assert.equal(signal?.reason, `a11ign/a11ign #5755 (no ticket holds it): changes requested by ${REVIEWER} at abcdef1`);
});

test("A11-542: changes requested for 19 minutes is not listed yet", () => {
  const state = stateOf([review("CHANGES_REQUESTED", 19 * MIN)]);
  assert.equal(ticketlessSignal({ url: URL, state, feedback: GREEN }, NOW), null);
});

test("A11-542: the same pull request after a new push is not listed: the review is at an older commit", () => {
  const state = stateOf([review("CHANGES_REQUESTED", 60 * MIN)], PUSHED);
  const feedback = feedbackOf([], 0, PUSHED);
  assert.equal(ticketlessSignal({ url: URL, state, feedback }, NOW), null);
});

test("A11-542: approved at the head is not listed, and nor is a block an approval at the head came after", () => {
  const state = stateOf([review("APPROVED", 60 * MIN)]);
  assert.equal(ticketlessSignal({ url: URL, state, feedback: GREEN }, NOW), null);
  const thenApproved = stateOf([review("CHANGES_REQUESTED", 60 * MIN), review("COMMENTED", 40 * MIN), review("APPROVED", 30 * MIN, { author: "a-person" })]);
  assert.equal(ticketlessSignal({ url: URL, state: thenApproved, feedback: GREEN }, NOW), null);
});

test("A11-542: red at the head for 21 minutes is listed, with the failing checks; red at an older head is not", () => {
  const signal = ticketlessSignal({ url: URL, state: stateOf([]), feedback: feedbackOf(["suite", "lint"], 21 * MIN) }, NOW);
  assert.equal(signal?.reason, "a11ign/a11ign #5755 (no ticket holds it): is red at abcdef1: suite, lint");
  assert.equal(signal?.since, NOW - 21 * MIN);
  assert.equal(ticketlessSignal({ url: URL, state: stateOf([], PUSHED), feedback: feedbackOf(["suite"], 21 * MIN) }, NOW), null);
  assert.equal(ticketlessSignal({ url: URL, state: stateOf([]), feedback: null }, NOW), null, "unread feedback says nothing is red");
});

test("A11-542: changes requested and red together are one signal, with both reasons and the earlier since", () => {
  const signal = ticketlessSignal({ url: URL, state: stateOf([review("CHANGES_REQUESTED", 25 * MIN)]), feedback: feedbackOf(["suite"], 5 * MIN) }, NOW);
  assert.equal(signal?.since, NOW - 25 * MIN);
  assert.equal(signal?.reason, `a11ign/a11ign #5755 (no ticket holds it): changes requested by ${REVIEWER} at abcdef1; is red at abcdef1: suite`);
});

test("A11-618: the board's stop of its reruns is listed once it stopped more than 20 minutes ago, in its words, with the act for a stopped rerun", () => {
  const stop = { at: NOW - 21 * MIN, words: "is blocked behind a cancelled run of gate at abcdef12: cancelled 3 times, the board has stopped rerunning it; a new push or a rerun clears it" };
  const signal = ticketlessSignal({ url: URL, state: stateOf([review("APPROVED", 60 * MIN)]), feedback: GREEN, stop }, NOW);
  assert.equal(signal?.reason, `a11ign/a11ign #5755 (no ticket holds it): ${stop.words}`);
  assert.equal(signal?.since, NOW - 21 * MIN);
  assert.match(signal?.act ?? "", /a person reruns the cancelled run of the required check on .* by hand/);
  const state = stateOf([review("APPROVED", 60 * MIN)]);
  assert.equal(ticketlessSignal({ url: URL, state, feedback: GREEN, stop: { ...stop, at: NOW - 19 * MIN } }, NOW), null, "not yet at 19 minutes");
});

test("A11-618: a stop beside changes requested is one signal with both reasons, the earlier since, and the review's act", () => {
  const stop = { at: NOW - 21 * MIN, words: "is blocked behind a cancelled run of gate at abcdef12: cancelled 3 times" };
  const signal = ticketlessSignal({ url: URL, state: stateOf([review("CHANGES_REQUESTED", 30 * MIN)]), feedback: GREEN, stop }, NOW);
  assert.equal(signal?.since, NOW - 30 * MIN);
  assert.equal(signal?.reason, `a11ign/a11ign #5755 (no ticket holds it): changes requested by ${REVIEWER} at abcdef1; ${stop.words}`);
  assert.match(signal?.act ?? "", /^no board action: a person answers the review.*; and the board stopped rerunning a cancelled run, which a person reruns by hand$/);
});

test("HEY-157: a pull request the board could not hand off is listed with the reason as the act, and an approved conflict is listed as its case once the hand-off failed", () => {
  const approved = stateOf([review("APPROVED", 40 * MIN, { author: "dana" })]);
  const conflicting = { ...feedbackOf([], 0), conflicting: true, approvedAtHead: true, base: "main" } as PullFeedback;
  assert.equal(ticketlessSignal({ url: URL, state: approved, feedback: conflicting }, NOW), null, "no signal for a conflict that the board did not fail to hand off");
  const signal = ticketlessSignal({ url: URL, state: approved, feedback: conflicting, failedHandOff: { words: "the board could not file a ticket for it: the tracker is full", conflictSince: NOW - 25 * MIN } }, NOW);
  assert.equal(signal?.reason, `a11ign/a11ign #5755 (no ticket holds it): conflicts with main at abcdef1, approved`);
  assert.equal(signal?.since, NOW - 25 * MIN);
  assert.match(signal?.act ?? "", /^the board could not file a ticket for it: the tracker is full: a person answers the review on /);
});
