// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- pure functions over a run and the review lines the pool read
/** module: HEY-277 -- when a run that stopped on a reviewer's block leaves Needs you because the reviewer is looking at the block again */
import { test } from "node:test";
import assert from "node:assert/strict";
import { pullReviewText, reviewerDialogLine, type PullRead } from "./pull-review-state.ts";
import { runStatus, workStatus } from "./pull-status-and-notes.ts";
import { rereviewedBlocks } from "./rereviewing.ts";
import { reasonOf } from "./run-reason.ts";
import type { ViewEntry } from "./view-types-and-filters.ts";

const ONE = "https://github.com/x/y/pull/1";
const TWO = "https://github.com/x/y/pull/2";
const HEAD = "1e364979aaaa";
const ASKED = "The feedback round ended with no new push and no reply.";
const STALE = `x/y #1 has sat changes requested at \`${HEAD.slice(0, 8)}\` for more than 30 minutes, with no new push and no run: a person decides`;

const READ: PullRead = { head: HEAD, settled: true, reviewing: true, verdict: "changes requested", earlier: null, refusal: null, unposted: null, rereview: true };
const RUNNING = pullReviewText(READ);
const ENDED = pullReviewText({ ...READ, reviewing: false, rereview: false });
const blockedAt = { head: HEAD, approved: false, review: "changes-requested" } as const;

/** A run that ended `needs-human` on the block of pull request {@link ONE}, with `over` in place of its fields. */
const stopped = (over: Partial<ViewEntry> = {}): ViewEntry => ({
  ticket: { key: "HEY-265" }, phase: "finished", outcome: { kind: "needs-human", reason: ASKED }, review: [{ repo: "y", url: ONE }],
  outcomeBlocks: { [ONE]: HEAD }, outcomeHeads: { [ONE]: HEAD }, pullHeads: { [ONE]: blockedAt }, ...over,
});

/** The status `entry` reads as the board sends it while the pool reads `reviews`. */
const statusOf = (entry: ViewEntry, reviews: Readonly<Record<string, string>> = { [ONE]: RUNNING }): string => runStatus(sent(entry, reviews));

/** `entry` as the board sends it while the pool reads `reviews`. */
function sent(entry: ViewEntry, reviews: Readonly<Record<string, string>>): ViewEntry {
  const rereviewing = rereviewedBlocks(entry, reviews);
  return rereviewing.length === 0 ? entry : { ...entry, rereviewing };
}

test("HEY-277: a run stopped on a block leaves Needs you while its re-review runs, and returns when it ends with the block standing", () => {
  const during = sent(stopped(), { [ONE]: RUNNING });
  assert.equal(runStatus(during), "awaiting-review");
  assert.deepEqual(reasonOf(during), { line: "The reviewer is looking again at x/y #1 at `1e364979`", question: ASKED });
  assert.equal(workStatus(during), "needs-you", "what the pool watches and resumes does not change");
  const ended = sent(stopped(), { [ONE]: ENDED });
  assert.equal(runStatus(ended), "needs-you");
  assert.ok(reasonOf(ended).line?.includes(ASKED));
});

test("HEY-277: a run handed back for a stale block, or one that asked under contradicts, leaves too", () => {
  const handedBack = stopped({ outcome: { kind: "reviewed", prs: [{ repo: "y", url: ONE }] }, outcomeBlocks: undefined, handedBack: STALE });
  assert.equal(runStatus(sent(handedBack, { [ONE]: RUNNING })), "awaiting-review");
  assert.equal(reasonOf(sent(handedBack, { [ONE]: RUNNING })).question, STALE);
  assert.equal(runStatus(sent(stopped({ outcome: { ...stopped().outcome!, escalation: "contradicts" } }), { [ONE]: RUNNING })), "awaiting-review");
});

test("HEY-277: a run whose question the review cannot answer stays", () => {
  assert.equal(statusOf(stopped({ outcome: { ...stopped().outcome!, escalation: "access" } })), "needs-you");
  assert.equal(statusOf(stopped({ outcome: { ...stopped().outcome!, escalation: "access" }, handedBack: STALE })), "needs-you");
  assert.equal(statusOf(stopped({ handedBack: "The board's 3 rounds are used up" })), "needs-you");
  assert.equal(statusOf(stopped({ outcomeBlocks: undefined })), "needs-you");
  assert.equal(statusOf(stopped({ outcome: { ...stopped().outcome!, unreadable: true } })), "needs-you");
  assert.equal(statusOf(stopped({ outcome: { ...stopped().outcome!, edit: { title: "A better title", why: "the title names the wrong thing" } } })), "needs-you");
  assert.equal(statusOf(stopped({ reviewerRefused: "herdr refused the reviewer of x/y #1 twice" })), "needs-you");
});

test("HEY-277: a reviewer stopped on a dialog, or a review state not read yet, leaves the run in the lane", () => {
  assert.equal(statusOf(stopped(), { [ONE]: reviewerDialogLine("Allow this command?") }), "needs-you");
  assert.equal(statusOf(stopped(), {}), "needs-you");
});

test("HEY-277: a run blocked on two pull requests leaves only while both are re-reviewed", () => {
  const both = stopped({ review: [{ repo: "y", url: ONE }, { repo: "y", url: TWO }], outcomeBlocks: { [ONE]: HEAD, [TWO]: HEAD }, outcomeHeads: { [ONE]: HEAD, [TWO]: HEAD }, pullHeads: { [ONE]: blockedAt, [TWO]: blockedAt } });
  assert.equal(statusOf(both, { [ONE]: RUNNING, [TWO]: ENDED }), "needs-you");
  assert.equal(runStatus(sent(both, { [ONE]: RUNNING, [TWO]: RUNNING })), "awaiting-review");
});
