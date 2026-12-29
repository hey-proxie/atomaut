import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { Review, ReviewState } from "../../plugins/contracts/code-host/review.types.ts";
import { handOffCase, handOffLine, handOffTicket, isDue } from "./hand-off.ts";

const MIN = 60_000;
const NOW = 1_764_950_000_000;
const URL = "https://github.com/a11ign/announcement-emulator/pull/113";
const HEAD = "abcdef1234567890";
const OTHER = "0123456fedcba987";

const review = (state: string, ago: number, by: Partial<Pick<Review, "commit" | "author">> = {}): Review => ({ author: "a11ign-reviewer[bot]", commit: HEAD, ...by, state, at: NOW - ago });

/** The state at `head` with `reviews`, whose view carries each review's body (`bodies`, in the order of the reviews), the pull request's title and its branches. */
const stateOf = (reviews: readonly Review[], bodies: readonly string[] = []): ReviewState => ({
  head: HEAD, trust: "inside", reviews, settled: true,
  view: { title: "feat: add the sweep", headRefName: "feat/sweep", baseRefName: "main", reviews: reviews.map(({ commit, at }, index) => ({ body: bodies[index], commit: { oid: commit }, submittedAt: new Date(at).toISOString() })) },
});

const feedbackOf = (over: Partial<Record<string, unknown>> = {}): PullFeedback => ({ head: HEAD, failing: [], failedAt: null, conflicting: false, approvedAtHead: false, base: "main", ...over }) as unknown as PullFeedback;

test("HEY-157: the newest side-taking review at the head decides the case: changes requested is one, an approval after it is none", () => {
  const requested = stateOf([review("CHANGES_REQUESTED", 30 * MIN)]);
  assert.deepEqual(handOffCase({ url: URL, state: requested, feedback: feedbackOf() }), { kind: "changes-requested", head: HEAD, by: "a11ign-reviewer[bot]", reviewedAt: NOW - 30 * MIN });
  const overridden = stateOf([review("CHANGES_REQUESTED", 30 * MIN), review("APPROVED", 10 * MIN)]);
  assert.equal(handOffCase({ url: URL, state: overridden, feedback: feedbackOf() }), null);
  const older = stateOf([review("CHANGES_REQUESTED", 30 * MIN, { commit: OTHER })]);
  assert.equal(handOffCase({ url: URL, state: older, feedback: feedbackOf() }), null, "a review at an older commit does not block the head");
});

test("HEY-157: a conflict is a case only when the pull request is approved at the head, the feedback was read at that head, and GitHub says it conflicts", () => {
  const approved = stateOf([review("APPROVED", 40 * MIN)]);
  const conflicting = feedbackOf({ conflicting: true, approvedAtHead: true });
  assert.deepEqual(handOffCase({ url: URL, state: approved, feedback: conflicting }), { kind: "conflict", head: HEAD, by: "a11ign-reviewer[bot]", reviewedAt: NOW - 40 * MIN });
  assert.equal(handOffCase({ url: URL, state: approved, feedback: feedbackOf({ approvedAtHead: true }) }), null, "no conflict");
  assert.equal(handOffCase({ url: URL, state: approved, feedback: { ...conflicting, head: OTHER } }), null, "the two reads are at different heads");
  assert.equal(handOffCase({ url: URL, state: approved, feedback: null }), null, "feedback that was not read");
  assert.equal(handOffCase({ url: URL, state: stateOf([]), feedback: conflicting }), null, "no review at the head approves");
});

test("HEY-157: approval and then changes requested at the head is changes requested, and a conflict does not turn it into the other case", () => {
  const state = stateOf([review("APPROVED", 50 * MIN), review("CHANGES_REQUESTED", 20 * MIN)]);
  assert.equal(handOffCase({ url: URL, state, feedback: feedbackOf({ conflicting: true, approvedAtHead: false }) })?.kind, "changes-requested");
});

test("HEY-157: a case is due once it has held for longer than 20 minutes", () => {
  assert.deepEqual([isDue(NOW - 19 * MIN, NOW), isDue(NOW - 20 * MIN, NOW), isDue(NOW - 21 * MIN, NOW)], [false, false, true]);
});

test("HEY-157: the ticket for changes requested names the pull request, quotes the whole review, and carries a 45 minute budget and its search line", () => {
  const body = "Missing tests.\n\nAdd a case for the empty list.";
  const state = stateOf([review("CHANGES_REQUESTED", 30 * MIN)], [body]);
  const found = present(handOffCase({ url: URL, state, feedback: feedbackOf() }), "the hand-off case of the review pull");
  const { title, description, decision } = handOffTicket({ url: URL, state, feedback: feedbackOf() }, found);
  assert.equal(title, "fix(announcement-emulator): answer the changes requested on a11ign/announcement-emulator #113");
  assert.equal(decision, "filed by the board from a ticketless pull request: changes-requested");
  assert.match(description, /^https:\/\/github\.com\/a11ign\/announcement-emulator\/pull\/113 \("feat: add the sweep", `feat\/sweep` into `main`\) is an open pull request that no ticket holds\./);
  assert.match(description, /## Finding\n\n> Changes requested by a11ign-reviewer\[bot\] at abcdef1:\n>\n> Missing tests\.\n>\n> Add a case for the empty list\./);
  assert.match(description, /## What to do\n\nWork on the pull request's own branch `feat\/sweep`\. Never open a new pull request\.\nEnd with a `ready-pr` outcome that names https:\/\/github\.com\/a11ign\/announcement-emulator\/pull\/113/);
  assert.match(description, /## Acceptance\n\nEvery change the review at abcdef1 requests is made or answered on the pull request, and its checks are green\./);
  assert.match(description, /## Time budget\n\n45 minutes\.\n/);
  assert.ok(description.trimEnd().endsWith(handOffLine(URL, HEAD)), "the search line is last");
});

test("HEY-157: the ticket for a conflict names the base and the approver, and tells the worker to merge the base, never rebase", () => {
  const state = stateOf([review("APPROVED", 40 * MIN, { author: "dana" })]);
  const feedback = feedbackOf({ conflicting: true, approvedAtHead: true });
  const { title, description, decision } = handOffTicket({ url: URL, state, feedback }, present(handOffCase({ url: URL, state, feedback }), "the hand-off case of the conflicting pull"));
  assert.equal(title, "fix(announcement-emulator): resolve the merge conflict on a11ign/announcement-emulator #113");
  assert.equal(decision, "filed by the board from a ticketless pull request: conflict");
  assert.match(description, /> Approved by dana at abcdef1, and it conflicts with `main` \(GitHub: CONFLICTING or DIRTY\)\./);
  assert.match(description, /Merge `main` into the branch\. Never rebase it and never force-push\./);
  assert.match(description, /## Acceptance\n\nThe pull request merges cleanly into `main` and its checks are green\./);
  assert.match(description, /## Time budget\n\n45 minutes\./);
});

test("HEY-157: a review body is quoted whole up to 10,000 characters, and the title is cut to the tracker's limit", () => {
  const state = stateOf([review("CHANGES_REQUESTED", 30 * MIN)], ["x".repeat(12_000)]);
  const { description } = handOffTicket({ url: URL, state, feedback: null }, present(handOffCase({ url: URL, state, feedback: null }), "the hand-off case of the long body"));
  assert.equal(present(description.match(/x+/), "the quoted body run in the description")[0].length, 10_000);
  const long = `https://github.com/a11ign/${"r".repeat(300)}/pull/1`;
  const longUrlHandOffCase = present(handOffCase({ url: long, state, feedback: null }), "the hand-off case of the long url");
  assert.equal(handOffTicket({ url: long, state, feedback: null }, longUrlHandOffCase).title.length, 200);
});
