import assert from "node:assert/strict";
import { test } from "node:test";

import { reviewLinesOf, unlistedPulls } from "../queue-view/board-view.ts";
import { isPullReadyToMerge, isReadyToMerge, mergeWaitLine } from "./pull-readiness.ts";
import { claimWarning, pullReviewText } from "./pull-review-state.ts";
import type { PullRead } from "./pull-review-state.types.ts";
import { isPublishable } from "./pull-status-and-notes/publish-offers.ts";
import { isWatched } from "./pull-status-and-notes/pull-watch.ts";
import { runActions } from "./pull-status-and-notes/run-actions.ts";
import { runStatus } from "./pull-status-and-notes/status-and-holds.ts";
import { checkNote, reasonOf } from "./run-reason.ts";
import { GREEN_HEAD, read, run, TICKETS } from "./view-entries-fixture.ts";
import { type PullHead, type ViewEntry } from "./view-types-and-filters.ts";
import { isSelectable } from "./view-types-and-filters/ticket-tree.ts";

const waiting = (checkHeads: ViewEntry["checkHeads"]) => reviewedRun({ approved: false, review: "none", red: ["gate", "refusalOwners"] }, { checkHeads }).entry;

/**
 * A reviewed run on one open pull request: the card's status, its reason line and its outcome.
 * @param head what the watch read at the pull request's head, or null when it read none
 * @param fields the run's other fields, over the default
 */
function reviewedRun(head: Partial<PullHead> | null, fields: Partial<ViewEntry> = {}) {
  const url = "https://github.com/a11ign/a11ign/pull/5717";
  const entry = run({ outcome: { kind: "reviewed", prs: [{ repo: "a11ign", url }] }, pullStates: { [url]: "open" }, ...(head !== null && { pullHeads: { [url]: { ...GREEN_HEAD, head: "58848c34a1b2", ...head } } }), ...fields });
  return { entry, url, status: runStatus(entry), line: reasonOf(entry).line, kind: entry.outcome?.kind };
}


test("A11-179: a reviewed run whose pull request has no approval at its head is Awaiting review, and says review: none yet, with its outcome still reviewed", () => {
  const unreviewed = reviewedRun({ approved: false, review: "none" });
  assert.deepEqual([unreviewed.status, unreviewed.line, unreviewed.kind], ["awaiting-review", "review: none yet at 58848c34", "reviewed"]);
  const changes = reviewedRun({ approved: false, review: "changes-requested" });
  assert.deepEqual([changes.status, changes.line], ["awaiting-review", "changes requested at 58848c34"]);
  assert.equal(isPublishable(unreviewed.entry), false, "a person cannot tick Publish on it");
  assert.equal(isWatched(unreviewed.entry), true, "and it is read again until it merges, or it could never become ready");
});

test("a review comment at the head is named where no review is, and the run still awaits an approving review: it is never an approval", () => {
  const commentReview = { author: "ci-bot", at: 1 };
  const commented = reviewedRun({ approved: false, review: "none", commentReview });
  assert.deepEqual([commented.status, commented.line, commented.kind], ["awaiting-review", "review comment by ci-bot at 58848c34, awaiting approval", "reviewed"]);
  assert.deepEqual([isPullReadyToMerge(commented.entry, commented.url), isReadyToMerge(commented.entry), isPublishable(commented.entry)], [false, false, false], "not ready, whatever the comment says");
  assert.equal(reviewedRun({ approved: false, review: "none", commentReview, red: ["gate"] }).line, "review comment by ci-bot at 58848c34, awaiting approval; checks red: gate", "one clause, then the checks");
  assert.equal(reviewedRun({ approved: false, review: "none" }).line, "review: none yet at 58848c34", "without one the card says what it said");
  assert.equal(reviewedRun({ approved: false, review: "changes-requested", commentReview }).line, "changes requested at 58848c34", "changes requested outranks it");
  const approved = reviewedRun({ commentReview });
  assert.deepEqual([approved.status, isPullReadyToMerge(approved.entry, approved.url)], ["ready-to-merge", true], "an approved head reads as it did");
});

test("A11-179: a reviewed run whose pull request is approved but has a required check red is Awaiting review, and names the check", () => {
  const red = reviewedRun({ red: ["gate"] });
  assert.deepEqual([red.status, red.line, red.kind], ["awaiting-review", "checks red: gate", "reviewed"]);
  const both = reviewedRun({ approved: false, review: "none", red: ["gate", "refusalOwners"] });
  assert.equal(both.line, "review: none yet at 58848c34; checks red: gate, refusalOwners", "the review first, then the checks");
  const running = reviewedRun({ pending: ["gate", "suite"] });
  assert.deepEqual([running.status, running.line], ["awaiting-review", "checks not passed: gate, suite"], "a required check that has not concluded is not green");
  const all = reviewedRun({ review: "none", red: ["gate"], pending: ["suite"] });
  assert.equal(all.line, "review: none yet at 58848c34; checks red: gate; checks not passed: suite", "in the order review, red, running");
});

test("A11-179: a reviewed run whose pull request is approved at its head with every required check green is Ready to merge, with nothing it waits on", () => {
  const ready = reviewedRun({});
  assert.deepEqual([ready.status, ready.line, ready.kind, isPublishable(ready.entry), isReadyToMerge(ready.entry), mergeWaitLine(ready.entry)], ["ready-to-merge", null, "reviewed", true, true, null]);
});

test("A11-179: a pull request the watch has not read for readiness, or whose host does not say, is not proven ready: not read yet", () => {
  assert.deepEqual([reviewedRun(null).status, reviewedRun(null).line], ["awaiting-review", "not read yet"], "no watch has recorded a head");
  const url = reviewedRun(null).url;
  for (const [why, head] of [["a head recorded before readiness was read", { head: "h1", approved: true }], ["a host that does not say its checks", { head: "h1", approved: true, review: "approved", red: [] }],
    ["a host that does not say its review", { head: "h1", approved: true, red: [], pending: [] }]] as const) {
    const unread = run({ outcome: { kind: "reviewed", prs: [{ url }] }, pullStates: { [url]: "open" }, pullHeads: { [url]: head } });
    assert.deepEqual([runStatus(unread), reasonOf(unread).line], ["awaiting-review", "not read yet"], why);
  }
});

test("A11-179: every open pull request of a reviewed run has to be ready, and each is named by its address when more than one waits", () => {
  const [one, two] = ["https://github.com/a11ign/agent-org/pull/1", "https://github.com/a11ign/control/pull/2"];
  const both = (second: object) => run({ outcome: { kind: "reviewed", prs: [{ url: one }, { url: two }] }, pullStates: { [one]: "open", [two]: "open" }, pullHeads: { [one]: GREEN_HEAD, [two]: { ...GREEN_HEAD, ...second } } });
  assert.equal(runStatus(both({})), "ready-to-merge");
  assert.deepEqual([runStatus(both({ red: ["gate"] })), reasonOf(both({ red: ["gate"] })).line], ["awaiting-review", "a11ign/control #2: checks red: gate"], "one pull request that is not ready is enough");
  assert.equal(reasonOf(both({ review: "none", approved: false })).line, "a11ign/control #2: review: none yet at 1a2b3c4d");
  const merged = run({ outcome: { kind: "reviewed", prs: [{ url: one }, { url: two }] }, pullStates: { [one]: "open", [two]: "merged" }, pullHeads: { [one]: GREEN_HEAD } });
  assert.equal(runStatus(merged), "ready-to-merge", "a merged pull request is not waited for");
});

test("A11-179: a check red that the board named not this run's is marked so in the red clause, only at the head it was named for, and the card's note names where and who owns it", () => {
  const url = "https://github.com/a11ign/a11ign/pull/5717";
  const named = waiting({ [url]: { head: "58848c34a1b2", step: "not-ours", note: "refusalOwners is red on main / not this run's; owned by A11-127", notOurs: { refusalOwners: "A11-127" } } });
  assert.equal(reasonOf(named).line, "review: none yet at 58848c34; checks red: gate, refusalOwners (not this run's)");
  assert.equal(checkNote(named), "refusalOwners is red on main / not this run's; owned by A11-127", "the note says where it is red and which ticket owns it");
  assert.equal(runStatus(named), "awaiting-review", "a red check that is not the run's still keeps the pull request from being ready: GitHub would not merge it");
  const stale = waiting({ [url]: { head: "0ld0ld0ld0ld", step: "not-ours", note: "x", notOurs: { refusalOwners: null } } });
  assert.equal(reasonOf(stale).line, "review: none yet at 58848c34; checks red: gate, refusalOwners", "a record made at another head marks nothing");
});

test("A11-179, HEY-105: a reviewed or ready-pr run that is Awaiting review gets the clause line; a handed-back run and a Published one keep their own", () => {
  const url = "https://github.com/a11ign/a11ign/pull/5717";
  const unready = { approved: false, review: "none" as const };
  assert.equal(reasonOf(run({ outcome: { kind: "ready-pr", prs: [{ url }] }, pullStates: { [url]: "open" }, pullHeads: { [url]: { ...GREEN_HEAD, ...unready, head: "58848c34a1b2" } } })).line, "review: none yet at 58848c34");
  assert.equal(reasonOf(reviewedRun(unready, { handedBack: "keeps getting feedback" }).entry).line, "Off the escalation list: keeps getting feedback");
  const published = reviewedRun(unready, { published: { link: null } });
  assert.deepEqual([published.status, published.line], ["published", null], "a published run is as it was");
  assert.equal(reasonOf(reviewedRun(unready, { pullStates: { "https://github.com/a11ign/a11ign/pull/5717": "merged" } }).entry).line, "completed: a11ign/a11ign #5717 merged");
});

test("A11-119: a pull request's review state reads as the board words it, for each state the pool can read", () => {
  const cases: [string, PullRead | null][] = [
    ["review state not read", null],
    ["awaiting review at 91bf0677", read()],
    ["reviewing", read({ reviewing: true })],
    ["changes requested at 68bd2e8d, new head 91bf0677 not yet reviewed", read({ earlier: { head: "68bd2e8daaaa", word: "changes requested" } })],
    ["changes requested at 91bf0677", read({ verdict: "changes requested" })],
    ["approved at 91bf0677", read({ verdict: "approved" })],
    ["dismissed at 91bf0677", read({ verdict: "dismissed" })],
    ["waiting for checks at 91bf0677", read({ settled: false })],
    ["not reviewed: no reviewer: its author is outside the org", read({ refusal: "no reviewer: its author is outside the org" })],
    ["awaiting review at 91bf0677", read({ earlier: { head: "68bd2e8daaaa", word: "approved" } })],
    ["re-review asked by reply at 91bf0677", read({ reviewing: true, verdict: "changes requested", rereview: true })],
  ];
  for (const [text, state] of cases) assert.equal(pullReviewText(state), text);
});

test("A11-156: a re-review a reply asked for is worded before the reviewer being live and before the block it answers, and says the claim it took over", () => {
  assert.equal(pullReviewText(read({ reviewing: true, verdict: "changes requested", rereview: true })), "re-review asked by reply at 91bf0677");
  assert.equal(pullReviewText(read({ reviewing: true, verdict: "changes requested", rereview: true, tookOver: "took over the claim of pool-a" })), "re-review asked by reply at 91bf0677 (took over the claim of pool-a)");
  assert.equal(pullReviewText(read({ verdict: "changes requested", rereview: false })), "changes requested at 91bf0677", "a re-review that has ended reads as the block that stands");
  assert.equal(pullReviewText(read({ reviewing: true, verdict: "approved" })), "reviewing", "an approval's reviewer still being open reads as it always did");
});

const FORBIDDEN = "gh: Resource not accessible by integration (HTTP 403)";

test("A11-172: a pull request whose claim cannot be written reads `cannot claim for review: <reason>`, ahead of a re-review's standing block, and a reviewer started without a claim says so", () => {
  const refused = { reason: FORBIDDEN, started: false };
  assert.equal(pullReviewText(read({ unclaimed: refused, refusal: "no reviewer for x: its claim could not be made" })), `cannot claim for review: ${FORBIDDEN}`);
  assert.equal(pullReviewText(read({ unclaimed: refused, verdict: "changes requested" })), `cannot claim for review: ${FORBIDDEN}`, "a re-review that cannot be claimed is seen under the block it answers");
  const alone = { reason: FORBIDDEN, started: true };
  assert.equal(pullReviewText(read({ unclaimed: alone, reviewing: true })), `reviewing without a claim: ${FORBIDDEN}`);
  assert.equal(pullReviewText(read({ unclaimed: alone, reviewing: false, verdict: "approved" })), "approved at 91bf0677", "once its verdict is posted the line is the verdict's");
  assert.equal(pullReviewText(read({ unclaimed: alone, reviewing: true, verdict: "changes requested", rereview: true })), `re-review asked by reply at 91bf0677 (reviewing without a claim: ${FORBIDDEN})`, "a re-review started without a claim says so too");
  assert.equal(pullReviewText(read({ reviewing: true })), "reviewing", "a claim that was written says nothing");
});

test("A11-172: one board warning covers every pull request that cannot be claimed, naming each reason once and counting the pull requests", () => {
  assert.equal(claimWarning([]), null);
  assert.equal(claimWarning([read(), read({ reviewing: true })]), null, "no claim problem, no warning");
  const refused = (reason: string) => read({ unclaimed: { reason, started: false } });
  assert.equal(claimWarning([refused(FORBIDDEN), refused(FORBIDDEN), refused(FORBIDDEN), read()]), `Reviews cannot be claimed on GitHub: ${FORBIDDEN} (3 pull requests). Run atomaut doctor.`);
  assert.equal(claimWarning([refused(FORBIDDEN)]), `Reviews cannot be claimed on GitHub: ${FORBIDDEN} (1 pull request). Run atomaut doctor.`);
  assert.equal(claimWarning([refused(FORBIDDEN), refused("gh: HTTP 502")]), `Reviews cannot be claimed on GitHub: ${FORBIDDEN}; gh: HTTP 502 (2 pull requests). Run atomaut doctor.`);
  const alone = read({ reviewing: true, unclaimed: { reason: FORBIDDEN, started: true } });
  assert.equal(claimWarning([alone, alone]), `Reviews start without a claim on GitHub: ${FORBIDDEN} (2 pull requests); no other instance is seen. Run atomaut doctor.`);
  assert.equal(claimWarning([alone, refused(FORBIDDEN)]), `Reviews cannot be claimed on GitHub: ${FORBIDDEN} (1 pull request). Reviews start without a claim on GitHub: ${FORBIDDEN} (1 pull request); no other instance is seen. Run atomaut doctor.`, "still one line when a second instance appears while one reviewer runs without a claim");
});

test("A11-119: a verdict on the current head says so before a verdict on an earlier one, and a reviewer live beats both", () => {
  assert.equal(pullReviewText(read({ verdict: "approved", earlier: { head: "68bd2e8daaaa", word: "changes requested" } })), "approved at 91bf0677");
  assert.equal(pullReviewText(read({ reviewing: true, verdict: "changes requested" })), "reviewing");
});

test("A11-119: a run row names the review state of each open pull request the pool has read, and no other", () => {
  const entry = { outcome: { kind: "needs-human" }, review: [{ url: "https://github.com/a11ign/control/pull/119" }, { url: "https://github.com/a11ign/control/pull/120" }],
    pullStates: { "https://github.com/a11ign/control/pull/120": "merged" } } as unknown as Parameters<typeof reviewLinesOf>[0];
  assert.deepEqual(reviewLinesOf(entry, { "https://github.com/a11ign/control/pull/119": "awaiting review at 91bf0677", "https://github.com/a11ign/control/pull/120": "approved at 1" }),
    ["a11ign/control #119: awaiting review at 91bf0677"], "the merged pull request is not open, and an unread one shows no line");
  assert.deepEqual(reviewLinesOf(entry, {}), [], "nothing is read yet: nothing is shown");
});

test("A11-119: the Pull requests section lists the pull requests the pool has read that no run lists, and none when every one belongs to a run", () => {
  const run = { outcome: { kind: "ready-pr", prs: [{ url: "https://github.com/a11ign/control/pull/119" }] } } as unknown as Parameters<typeof unlistedPulls>[0][number];
  const reviews = { "https://github.com/a11ign/control/pull/119": "reviewing", "https://github.com/a11ign/agent-org/pull/1800": "awaiting review at 91bf0677" };
  assert.deepEqual(unlistedPulls([run], reviews), [{ url: "https://github.com/a11ign/agent-org/pull/1800", label: "a11ign/agent-org #1800", text: "awaiting review at 91bf0677" }]);
  assert.deepEqual(unlistedPulls([run], { "https://github.com/a11ign/control/pull/119": "reviewing" }), [], "hidden when none is unlisted");
});

test("A11-134: a ticket the server says holds an open decision cannot be selected, and an ordinary one can", () => {
  const held = { ...TICKETS[0], needsDecision: { kind: "decision", reason: "held" } };
  assert.equal(isSelectable(held, []), false);
  assert.equal(isSelectable(TICKETS[0], []), true);
});

test("a finished run offers Talk to it when it ended with something to say, and not when it concluded, was stopped, completed or canceled", () => {
  const done = (outcome: ViewEntry["outcome"], fields: Partial<ViewEntry> = {}) => runActions({ ticket: { key: "NBF-1" }, phase: "finished", outcome, ...fields });
  assert.ok(done({ kind: "needs-human" }).includes("talk"), "a question is answered in the run's own session");
  assert.ok(done({ kind: "crashed" }).includes("talk"));
  assert.ok(done({ kind: "draft-pr", prs: [] }).includes("talk"), "a draft a person has a problem with");
  for (const concluded of [{ kind: "checked" }, { kind: "done" }, { kind: "stopped" }] as ViewEntry["outcome"][]) {
    assert.equal(done(concluded).includes("talk"), false, `${concluded?.kind}: nothing to talk about`);
  }
  assert.equal(done({ kind: "needs-human" }, { trackerState: "canceled" }).includes("talk"), false, "a canceled ticket is done");
  assert.equal(done({ kind: "needs-human" }, { workspace: "w1", pane: "w1:p1" }).includes("talk"), false, "a parked run's terminal is open already: it is Close, not Talk");
  assert.equal(runActions({ ticket: { key: "NBF-1" }, phase: "running" }).includes("talk"), false, "a live run is answered where it is");
});

test("A11-149: a reviewer that took over an expired claim says so while it works, and says nothing of a head it did not take one on", () => {
  const took = "took over the claim of pool-a, 60 min old with no verdict";
  assert.equal(pullReviewText(read({ reviewing: true, tookOver: took })), `reviewing (${took})`);
  assert.equal(pullReviewText(read({ reviewing: true })), "reviewing");
});
