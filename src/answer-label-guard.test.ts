// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- a pure function over fixtures; nothing reaches `gh`, `git` or the network
/**
 * a11ign/a11ign#4679: `answer:<session>` WITH NO QUESTION. The 2026-10-09T23:00Z replay put `answer:orchestrator` and `answer:product-manager` on closed rows whose newest
 * comment was a report. POSITIVE CONTROLS: the two ALLOWED cases (an open row asking the session, a claim-release note naming it) are the non-empty side the refusals are read
 * against, so a guard that refuses everything fails here.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { answerLabelRefusal } from "./answer-label-guard.ts";
import { CLAIM_RECORD_MARKER } from "./claims/claim-labels.ts";

/**
 * The two shapes `claimRecordComment` writes in `row-claim.ts`, spelled here so the test does not load the project declaration.
 * @param given what the claim note says
 * @param given.session the session the claim names
 * @param given.released whether the note is the release, not the claim
 */
const claimRecordComment = ({ session, released = false }: { session: string; released?: boolean }) =>
  `${CLAIM_RECORD_MARKER}\n**Claim record** -- ${released ? "released" : "claimed"} by \`${session}\`.\n\nClaimed-branch: b`;

const ask = (body: string, state = "OPEN", session = "orchestrator") => answerLabelRefusal({ state, lastComment: { body }, session });

test("a closed row is refused, even when its newest comment asks the session", () => {
  assert.match(String(ask("`orchestrator`, can you confirm the fleet is clean?", "CLOSED")), /closed row/);
  assert.match(String(ask("orchestrator, is it done?", "closed")), /closed row/);
});

test("an open row whose newest comment is a plain report is refused", () => {
  assert.match(String(ask("Merged in abc123. orchestrator should know the suite is green.")), /asks nothing/);
});

test("a question inside a code fence is not a question", () => {
  assert.match(String(ask("orchestrator:\n```\nls *.md?\n```\nDone.")), /asks nothing/);
});

test("a question that names another session is refused for this one", () => {
  assert.match(String(ask("product-manager, which Region do you want?")), /does not name orchestrator/);
});

test("a row with no comment, or an unreadable state, is refused", () => {
  assert.match(String(answerLabelRefusal({ state: "OPEN", lastComment: null, session: "orchestrator" })), /no comment/);
  assert.match(String(answerLabelRefusal({ state: "", lastComment: { body: "orchestrator?" }, session: "orchestrator" })), /unknown state/);
});

test("CONTROL: an open row whose newest comment asks the session is allowed", () => {
  assert.equal(ask("`orchestrator`: does the lab corpus carry protocol 21 captures?"), null);
  assert.equal(ask("What is the Region, product-manager?", "OPEN", "product-manager"), null);
});

test("CONTROL: a claim-release note naming the session is allowed, and a claim note is not", () => {
  assert.equal(answerLabelRefusal({ state: "OPEN", lastComment: { body: claimRecordComment({ session: "worker-1", released: true }) }, session: "worker-1" }), null);
  assert.match(String(answerLabelRefusal({ state: "OPEN", lastComment: { body: claimRecordComment({ session: "worker-1" }) }, session: "worker-1" })), /asks nothing/);
});

const asked = { body: "`orchestrator`: does the lab corpus carry protocol 21 captures?", createdAt: "2026-10-09T10:00:00Z" };
/**
 * A question raised once is not raised again on the next edition day, even when its owner cleared the label without commenting.
 * @param labelledAt the times the `answer:` label was given
 * @param lastComment the row's newest comment, as the gate reads it
 * @param lastComment.body the comment's text
 * @param lastComment.createdAt when the comment was written, when known
 */
const raisedAs = (labelledAt: string[], lastComment: { body: string; createdAt?: string } = asked) => answerLabelRefusal({ state: "OPEN", lastComment, session: "orchestrator", labelledAt });

test("a label already given AFTER the newest comment is not given again", () => {
  assert.match(String(raisedAs(["2026-10-09T10:05:00Z"])), /already labelled after the newest comment/);
  assert.match(String(raisedAs(["2026-10-09T10:00:00Z"])), /already labelled/, "the same second counts as after: the label answered this comment");
});

test("CONTROL: a label given BEFORE the newest comment does not stop a new question, and no earlier label is the ordinary case", () => {
  assert.equal(raisedAs(["2026-10-09T09:00:00Z"]), null);
  assert.equal(raisedAs([]), null);
  assert.equal(answerLabelRefusal({ state: "OPEN", lastComment: asked, session: "orchestrator" }), null);
});

test("an earlier label that cannot be compared with the newest comment is a refusal, never an allowance", () => {
  assert.match(String(raisedAs(["not a time"])), /cannot be compared/);
  assert.match(String(raisedAs(["2026-10-09T09:00:00Z"], { body: asked.body })), /cannot be compared/);
});
