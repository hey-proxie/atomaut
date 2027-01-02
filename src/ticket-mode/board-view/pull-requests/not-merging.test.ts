import assert from "node:assert/strict";
import { test } from "node:test";

import { notMergingItems } from "../../../mcp/attention/finished-pull-items.ts";
import type { PullFeedback } from "../../../plugins/contracts/code-host.ts";
import { isWatched } from "../pull-status-and-notes/pull-watch.ts";
import { runActions } from "../pull-status-and-notes/run-actions.ts";
import { shownStatus } from "../pull-status-and-notes/shown-status.ts";
import { runStatus, WAITS_ON_REVIEW, workStatus } from "../pull-status-and-notes/status-and-holds.ts";
import type { QueueHead } from "../queue-head.types.ts";
import { queueNote, reasonOf } from "../run-reason.ts";
import { type PullHead, RUN_STATUSES, type ViewEntry } from "../view-types-and-filters.ts";
import { APPROVED, ARM, FIRST_FLOW_NOTE, flowOf, FULL_FLOW, HEAD, HOUR_NOTE, LINE, MINUTE, never, NO_FLOW, NOW, PR, PRS, read, REPO, runWith, STUCK } from "./not-merging.test.support.ts";
import { firstFlowNote, markedHeads, mergeNote, NOT_MERGING_MINUTES, NOT_MERGING_NEEDS_YOU_MINUTES, notMergingLine, stuckForAnHourNote, whyNotMerging } from "./not-merging.ts";
import type { MarkWatch } from "./not-merging.types.ts";

test("A11-291: the thresholds are 15 minutes for the card and 60 for Needs you, and the status has the words the ticket gives it", () => {
  assert.deepEqual([NOT_MERGING_MINUTES, NOT_MERGING_NEEDS_YOU_MINUTES], [15, 60]);
  assert.equal(RUN_STATUSES.find(({ status }) => status === "not-merging")?.label, "Approved, not merging");
  assert.equal(WAITS_ON_REVIEW.has("not-merging"), true, "a board note may turn such a run into Needs you");
});

test("A11-291: a head is stamped when it is first read approved, green, mergeable and out of the queue, kept at the same head, and dropped by anything else", async () => {
  const first = await markedHeads({ [PR]: APPROVED }, { [PR]: read() }, { before: undefined, now: 1000, flowOf: never });
  assert.equal(first[PR].unmergedSince, 1000);
  const same = await markedHeads({ [PR]: APPROVED }, { [PR]: read() }, { before: first, now: 5000, flowOf: never });
  assert.equal(same[PR].unmergedSince, 1000, "a later read at the same head keeps the stamp, so the record does not change");
  const newHead = await markedHeads({ [PR]: { ...APPROVED, head: "new" } }, { [PR]: read({ head: "new" }) }, { before: first, now: 6000, flowOf: never });
  assert.equal(newHead[PR].unmergedSince, 6000, "a new head counts again");
  const dropped: [string, PullHead, Partial<PullFeedback>][] = [
    ["a review that is not an approval", { ...APPROVED, review: "none" }, {}],
    ["a red required check", { ...APPROVED, red: ["test"] }, {}],
    ["a required check still running", { ...APPROVED, pending: ["gate"] }, {}],
    ["a required check whose state was not read", { head: HEAD, approved: true, review: "approved" }, {}],
    ["a conflict", APPROVED, { conflicting: true }],
    ["a pull request in the merge queue", APPROVED, { queue: { queued: true, removals: [] } }],
    ["a host that does not say whether it is queued", APPROVED, { queue: undefined }],
    ["a merged pull request", APPROVED, { state: "merged" }],
  ];
  for (const [name, head, over] of dropped) {
    const marked = await markedHeads({ [PR]: head }, { [PR]: read(over) }, { before: first, now: 7000, flowOf: never });
    assert.equal("unmergedSince" in marked[PR], false, name);
  }
  const unread = await markedHeads({ [PR]: APPROVED }, {}, { before: first, now: 8000, flowOf: never });
  assert.equal("unmergedSince" in unread[PR], false, "a head the watch did not read carries no mark");
});

test("A11-291: the reason is asked for, and recorded, only once the pull request has been out of the queue for more than 15 minutes", async () => {
  const stamped = { [PR]: { ...APPROVED, unmergedSince: NOW } };
  const asked: string[] = [];
  const asking = async (repository: string) => { asked.push(repository); return NO_FLOW; };
  const early = await markedHeads({ [PR]: APPROVED }, { [PR]: read() }, { before: stamped, now: NOW + 15 * MINUTE, flowOf: asking });
  assert.equal("notMerging" in early[PR], false, "exactly 15 minutes is not more");
  assert.deepEqual(asked, [], "and nothing is asked of the host before then");
  const lateHeads = await markedHeads({ [PR]: APPROVED }, { [PR]: read() }, { before: stamped, now: NOW + 16 * MINUTE, flowOf: asking });
  const late = lateHeads[PR];
  assert.equal(late.unmergedSince, NOW);
  assert.equal(late.notMerging, "a11ign/plugin has no merge flow: auto-merge is not allowed, no .github/workflows/auto-arm.yml");
  assert.deepEqual(asked, [REPO]);
});

test("A11-291: the reason is the repository's missing flow when it can be read, else what the pull request itself says, else only that it is not in the queue", () => {
  assert.equal(whyNotMerging(REPO, read(), NO_FLOW), "a11ign/plugin has no merge flow: auto-merge is not allowed, no .github/workflows/auto-arm.yml");
  assert.equal(whyNotMerging(REPO, read(), flowOf({ autoMerge: false, armWorkflow: true })), "a11ign/plugin has no merge flow: auto-merge is not allowed");
  assert.equal(whyNotMerging(REPO, read(), flowOf({ autoMerge: true, armWorkflow: false })), "a11ign/plugin has no merge flow: no .github/workflows/auto-arm.yml");
  const flow = flowOf({ autoMerge: true, armWorkflow: true });
  assert.equal(whyNotMerging(REPO, read({ armed: false }), flow), "auto-merge is not on for it, and it is not in the merge queue");
  assert.equal(whyNotMerging(REPO, read({ armed: true }), flow), "auto-merge is on, but it is not in the merge queue");
  assert.equal(whyNotMerging(REPO, read(), flow), "it is not in the merge queue");
  assert.equal(whyNotMerging(REPO, read(), null), "it is not in the merge queue", "a repository the host could not read is not called flowless");
  assert.equal(whyNotMerging(REPO, read(), null), "it is not in the merge queue", "nor is a host that cannot be asked");
});

test("A11-291: a head that adds the arm workflow to a repository without one is marked as a first install the day it is approved, and no other head is", async () => {
  const adds = read({ files: ["README.md", ARM] });
  const justApproved = await markedHeads({ [PR]: APPROVED }, { [PR]: adds }, { before: undefined, now: NOW, flowOf: async () => NO_FLOW });
  assert.equal(justApproved[PR].firstFlow, true, "approved just now, no waiting");
  const withWorkflow = await markedHeads({ [PR]: APPROVED }, { [PR]: adds }, { before: undefined, now: NOW, flowOf: async () => (flowOf({ autoMerge: true, armWorkflow: true })) });
  assert.equal("firstFlow" in withWorkflow[PR], false, "a repository that has the workflow: an edit of it is any change");
  const unreadFlow = await markedHeads({ [PR]: APPROVED }, { [PR]: adds }, { before: undefined, now: NOW, flowOf: async () => null });
  assert.equal("firstFlow" in unreadFlow[PR], false, "a repository the host could not read is not called flowless");
  const unapproved = await markedHeads({ [PR]: { ...APPROVED, review: "none" } }, { [PR]: adds }, { before: undefined, now: NOW, flowOf: async () => NO_FLOW });
  assert.equal("firstFlow" in unapproved[PR], false, "an unapproved head waits");
  const noArm = await markedHeads({ [PR]: APPROVED }, { [PR]: read({ files: ["README.md"] }) }, { before: undefined, now: NOW, flowOf: never });
  assert.equal("firstFlow" in noArm[PR], false, "and nothing is asked of a pull request that touches no arm workflow");
  const merged = await markedHeads({ [PR]: APPROVED }, { [PR]: { ...adds, state: "merged" } }, { before: undefined, now: NOW, flowOf: async () => NO_FLOW });
  assert.equal("firstFlow" in merged[PR], false, "a merged one is done");
});

test("A11-291: a run with a stuck pull request reads Approved, not merging, with the reason on its card; one that is not stuck still reads Awaiting review", () => {
  assert.equal(runStatus(runWith(APPROVED)), "awaiting-review", "approved and merging or young: waiting is waiting");
  assert.equal(runStatus(runWith(STUCK)), "not-merging");
  assert.equal(shownStatus(runWith(STUCK), undefined), "not-merging");
  assert.equal(notMergingLine(runWith(STUCK)), LINE);
  assert.equal(reasonOf(runWith(STUCK)).line, LINE, "the card's line");
  assert.equal(RUN_STATUSES.find(({ status }) => status === runStatus(runWith(STUCK)))?.label, "Approved, not merging", "and the words the card shows for the status");
  assert.equal(notMergingLine(runWith(APPROVED)), null);
});

test("A11-291: a needs-human run whose pull request was approved, and a reviewed run that is not ready, read it too; a draft and a Ready to merge run keep what they read", () => {
  const approvedAnswer = { outcome: { kind: "needs-human", reason: "q" }, review: PRS, outcomeHeads: { [PR]: HEAD } } as Partial<ViewEntry>;
  assert.equal(runStatus(runWith(APPROVED, approvedAnswer)), "awaiting-review", "POSITIVE CONTROL: the answer is read as approved, and the run awaits review");
  assert.equal(runStatus(runWith(STUCK, approvedAnswer)), "not-merging");
  assert.equal(runStatus(runWith(STUCK, { outcome: { kind: "draft-pr", prs: PRS } })), "awaiting-review", "a draft waits for its Approve, and is not meant to merge");
  assert.deepEqual(runActions(runWith(STUCK, { outcome: { kind: "draft-pr", prs: PRS } })).slice(0, 1), ["approve"], "which is still offered");
  const ready = runWith({ ...STUCK }, { outcome: { kind: "reviewed", prs: PRS } });
  assert.equal(runStatus(ready), "ready-to-merge", "Approve and Publish are offered from Ready to merge, so its status is left as it is");
  assert.equal(reasonOf(ready).line, LINE, "but its card says why nothing merges it");
});

test("A11-291: a run with a pull request not merging is still watched and still offers Respond, so it is read again until it merges", () => {
  const stuck = runWith(STUCK);
  assert.deepEqual(runActions(stuck), ["respond", "talk", "dismiss"]);
  assert.deepEqual(runActions(runWith(APPROVED)), runActions(stuck), "the same actions as when it is Awaiting review");
});

test("A11-291: after more than an hour the note is the escalation list's access item, naming the pull request, its head and the reason; before that, and for a parked or draft run, it is null", () => {
  const hours = (minutes: number, over: Partial<ViewEntry> = {}) => runWith({ ...STUCK, unmergedSince: NOW - minutes * MINUTE }, over);
  assert.equal(stuckForAnHourNote(hours(61), NOW), HOUR_NOTE);
  assert.equal(stuckForAnHourNote(hours(60), NOW), null, "more than 60, not 60");
  assert.equal(stuckForAnHourNote(hours(24 * 60), NOW), HOUR_NOTE, "the note does not count minutes, so it is the same on every watch");
  assert.equal(stuckForAnHourNote(hours(90, { workspace: "w1" }), NOW), null, "a parked run is already a person's");
  assert.equal(stuckForAnHourNote(hours(90, { phase: "running" }), NOW), null);
  assert.equal(stuckForAnHourNote(hours(90, { outcome: { kind: "draft-pr", prs: PRS } }), NOW), null);
  assert.equal(stuckForAnHourNote(hours(90, { pullStates: { [PR]: "merged" } }), NOW), null, "a merged pull request is not stuck");
});

test("A11-291: a first install of a merge flow is a note the day it is approved, first among the notes, and its sentence is recognised", () => {
  const installing = runWith({ ...APPROVED, firstFlow: true });
  assert.equal(firstFlowNote(installing), FIRST_FLOW_NOTE);
  assert.equal(firstFlowNote(runWith(APPROVED)), null);
  assert.equal(firstFlowNote(runWith({ ...APPROVED, firstFlow: true }, { workspace: "w1" })), null, "a parked run is a person's already");
  assert.equal(mergeNote(installing, NOW), FIRST_FLOW_NOTE, "and it comes before the hour's");
});

test("A11-291: a flicker in what GitHub knows of mergeable keeps the count, and a conflict ends it", async () => {
  const stamped = { [PR]: { ...APPROVED, unmergedSince: NOW } };
  const unknownHeads = await markedHeads({ [PR]: APPROVED }, { [PR]: read({ mergeable: false }) }, { before: stamped, now: NOW + 5 * MINUTE, flowOf: never });
  assert.equal(unknownHeads[PR].unmergedSince, NOW, "UNKNOWN right after the base moved is not a change of the pull request");
  const uncounted = await markedHeads({ [PR]: APPROVED }, { [PR]: read({ mergeable: false }) }, { before: undefined, now: NOW, flowOf: never });
  assert.equal("unmergedSince" in uncounted[PR], false, "but a count is not started from it");
  const conflicted = await markedHeads({ [PR]: APPROVED }, { [PR]: read({ mergeable: false, conflicting: true }) }, { before: stamped, now: NOW + 5 * MINUTE, flowOf: never });
  assert.equal("unmergedSince" in conflicted[PR], false, "and a conflict ends it");
});

test("A11-291: a pull request into another branch than the default one (a stacked pull request) waits on its base and is not called stuck; the count still runs", async () => {
  const stamped = { [PR]: { ...APPROVED, unmergedSince: NOW } };
  const stackedHeads = await markedHeads({ [PR]: APPROVED }, { [PR]: read({ base: "a11-250-step-1" }) }, { before: stamped, now: NOW + 90 * MINUTE, flowOf: async () => FULL_FLOW });
  const stacked = stackedHeads[PR];
  assert.equal("notMerging" in stacked, false);
  assert.equal(stacked.unmergedSince, NOW);
  const mainHeads = await markedHeads({ [PR]: APPROVED }, { [PR]: read({ base: "main" }) }, { before: stamped, now: NOW + 90 * MINUTE, flowOf: async () => FULL_FLOW });
  assert.equal(mainHeads[PR].notMerging, "it is not in the merge queue");
  const unknownBaseHeads = await markedHeads({ [PR]: APPROVED }, { [PR]: read({ base: "a11-250-step-1" }) }, { before: stamped, now: NOW + 90 * MINUTE, flowOf: async () => null });
  assert.equal(unknownBaseHeads[PR].notMerging, "it is not in the merge queue", "where the default branch is not known it is called stuck, as before");
});

test("A11-291: a run reads Approved, not merging only when every open pull request is stuck; one still waiting for its review keeps the run Awaiting review, and the stuck one is still named", () => {
  const other = "https://github.com/a11ign/agent-org/pull/9";
  const two = runWith(STUCK, { outcome: { kind: "ready-pr", prs: [...PRS, { repo: "agent-org", url: other }] }, pullHeads: { [PR]: STUCK, [other]: { head: "99998888", approved: false, review: "none", red: [], pending: [] } } });
  assert.equal(runStatus(two), "awaiting-review");
  assert.equal(notMergingLine(two), LINE, "but the card still says why the one is not merging");
  const both = runWith(STUCK, { outcome: { kind: "ready-pr", prs: [...PRS, { repo: "agent-org", url: other }] }, pullHeads: { [PR]: STUCK, [other]: { ...STUCK, head: "99998888" } } });
  assert.equal(runStatus(both), "not-merging");
});

test("A11-291: the note is a note on the run and not a hand-back: a Needs you run is still watched, offers Respond, and a Ready to merge one still offers Publish", () => {
  const noted = runWith(STUCK, { mergeNote: HOUR_NOTE });
  assert.equal(runStatus(noted), "needs-you");
  assert.equal(workStatus(noted), "not-merging", "its work is unchanged");
  assert.equal(isWatched(noted), true, "so the board goes on reading its feedback, its conflicts and its red checks");
  assert.deepEqual(runActions(noted), ["respond", "talk", "dismiss"]);
  const ready = runWith(STUCK, { mergeNote: HOUR_NOTE, outcome: { kind: "reviewed", prs: PRS } });
  assert.equal(runStatus(ready), "needs-you");
  assert.equal(workStatus(ready), "ready-to-merge", "and Approve and Publish are offered from it as before");
  assert.equal(shownStatus(runWith(STUCK, { mergeNote: HOUR_NOTE, published: { link: null, at: 1 }, outcome: { kind: "reviewed", prs: PRS } }), undefined), "needs-you");
  assert.equal(workStatus(runWith(STUCK, { mergeNote: HOUR_NOTE, published: { link: null, at: 1 }, outcome: { kind: "reviewed", prs: PRS } })), "published", "a run posted for a person to merge stays Published underneath");
});

test("A11-305: the first-install note waits while the run's ticket has Decisions no round has answered, and comes back once it has none", () => {
  const installing = { ...APPROVED, firstFlow: true as const };
  const pending = runWith(installing, { decisionsPending: { at: NOW } });
  assert.equal(firstFlowNote(pending), null, "the pull request is about to change: no person is asked to merge it");
  assert.equal(mergeNote(pending, NOW), null);
  assert.equal(firstFlowNote(runWith(installing)), FIRST_FLOW_NOTE, "the same run without the mark is the card of A11-291");
});

const PRIVATE = { private: true, autoMerge: false, armWorkflow: false } as const;

test("A11-291: the reason for a private repository is the merge bot's: its absence, else that it has not merged the pull request; a private repository with the ruleset flow is read as any other", () => {
  assert.equal(whyNotMerging(REPO, read(), flowOf({ ...PRIVATE, mergeBot: false })), "a11ign/plugin has no merge flow: no .github/workflows/merge-bot.yml (a private repository's flow is the merge bot)");
  assert.equal(whyNotMerging(REPO, read(), flowOf({ ...PRIVATE, mergeBot: true })), "the merge bot (.github/workflows/merge-bot.yml) has not merged it");
  assert.equal(whyNotMerging(REPO, read(), flowOf({ private: true, mergeBot: false })), "it is not in the merge queue", "auto-merge and the arm workflow both there: the ordinary reason");
  assert.equal(whyNotMerging(REPO, read(), flowOf({ autoMerge: false, armWorkflow: false, mergeBot: true })), "a11ign/plugin has no merge flow: auto-merge is not allowed, no .github/workflows/auto-arm.yml", "a public repository's merge bot is not its flow");
});

test("A11-291: a head that adds the merge bot to a repository with neither workflow is a first install; one that adds it where the bot or the arm workflow already is, is not", async () => {
  const bot = ".github/workflows/merge-bot.yml";
  const adds = read({ files: ["README.md", bot] });
  const first = async (flow: ReturnType<typeof flowOf>) => {
    const heads = await markedHeads({ [PR]: APPROVED }, { [PR]: adds }, { before: undefined, now: NOW, flowOf: async () => flow });
    return "firstFlow" in heads[PR];
  };
  assert.equal(await first(flowOf({ ...PRIVATE, mergeBot: false })), true);
  assert.equal(await first(flowOf({ ...PRIVATE, mergeBot: true })), false, "the repository has the bot already");
  assert.equal(await first(flowOf({ autoMerge: true, armWorkflow: true, mergeBot: false })), false, "the repository has the arm workflow already");
});

const ARMED_BLOCKED = read({ armed: true, blocked: true, mergeable: true });
const WAITING: PullHead = { ...APPROVED, pending: ["gate"] };

/**
 * The heads `head` is marked as from `over`'s read at `now`, after `before`, in a repository whose flow merges into main.
 * @param head the pull request's head as the watch reads it
 * @param over the host's read of the pull request
 * @param watch the heads marked at the previous watch, and the time of this one
 */
const markedFrom = async (head: PullHead, over: PullFeedback, watch: MarkWatch): Promise<PullHead> => {
  const heads = await markedHeads({ [PR]: head }, { [PR]: over }, { before: watch.before, now: watch.now, flowOf: async () => FULL_FLOW });
  return heads[PR];
};

test("A11-481: an approved head armed and BLOCKED with a check still running is stamped armedBlockedSince from the first such read, which the card's count is not", async () => {
  const blocked = await markedFrom(WAITING, ARMED_BLOCKED, { before: undefined, now: 1000 });
  assert.deepEqual([blocked.armedBlockedSince, "unarmedSince" in blocked, "unmergedSince" in blocked], [1000, false, false]);
});

test("A11-481: an approved head auto-merge is not on for is stamped unarmedSince, green or with a check still running", async () => {
  const waiting = await markedFrom(WAITING, read({ armed: false }), { before: undefined, now: 2000 });
  const green = await markedFrom(APPROVED, read({ armed: false }), { before: undefined, now: 3000 });
  assert.deepEqual([waiting.unarmedSince, green.unarmedSince], [2000, 3000]);
});

test("A11-481: each stamp is kept from the last watch at the same head and reading", async () => {
  const stamped = { [PR]: { ...WAITING, armedBlockedSince: 1000, unarmedSince: 2000 } };
  const armed = await markedFrom(WAITING, ARMED_BLOCKED, { before: stamped, now: 5000 });
  const unarmed = await markedFrom(WAITING, read({ armed: false }), { before: stamped, now: 6000 });
  assert.deepEqual([armed.armedBlockedSince, unarmed.unarmedSince], [1000, 2000]);
});

test("A11-481: the stamps are dropped by a new head, the queue, a change of arming or BLOCKED, a red check, a conflict, a stacked base, or a host that does not say", async () => {
  const stamped = { [PR]: { ...WAITING, armedBlockedSince: NOW, unarmedSince: NOW } };
  const newHeads = await markedHeads({ [PR]: { ...WAITING, head: "new" } }, { [PR]: { ...ARMED_BLOCKED, head: "new" } }, { before: stamped, now: NOW + MINUTE, flowOf: async () => FULL_FLOW });
  assert.equal(newHeads[PR].armedBlockedSince, NOW + MINUTE, "a new head counts again");
  const dropped: [string, PullHead, Partial<PullFeedback>][] = [
    ["in the merge queue", WAITING, { queue: { queued: true, removals: [] } }],
    ["armed, not BLOCKED", WAITING, { armed: true, blocked: false }],
    ["armed, BLOCKED unsaid", WAITING, { armed: true, blocked: undefined }],
    ["arming unsaid", WAITING, { armed: undefined, blocked: true }],
    ["queue unsaid", WAITING, { queue: undefined }],
    ["a red required check", { ...WAITING, red: ["test"] }, {}],
    ["red checks not read", { head: HEAD, approved: true, review: "approved" }, {}],
    ["not approved", { ...WAITING, review: "none" }, {}],
    ["a conflict", WAITING, { conflicting: true }],
    ["merged", WAITING, { state: "merged" }],
  ];
  for (const [name, head, over] of dropped) {
    const heads = await markedHeads({ [PR]: head }, { [PR]: { ...ARMED_BLOCKED, ...over } }, { before: stamped, now: NOW + MINUTE, flowOf: async () => FULL_FLOW });
    assert.deepEqual(["armedBlockedSince" in heads[PR], "unarmedSince" in heads[PR]], [false, false], name);
  }
  const unread = await markedHeads({ [PR]: WAITING }, {}, { before: stamped, now: NOW + MINUTE, flowOf: never });
  assert.equal("armedBlockedSince" in unread[PR], false, "a head the watch did not read carries no mark");
});

test("A11-481: the flow is asked only once a stamp is older than 15 minutes, and a pull request into another branch than the default one then loses it; one whose branch is not known keeps it", async () => {
  const stacked = { ...ARMED_BLOCKED, base: "a11-250-step-1" };
  const stamped = { [PR]: { ...WAITING, armedBlockedSince: NOW } };
  const early = await markedHeads({ [PR]: WAITING }, { [PR]: stacked }, { before: stamped, now: NOW + 15 * MINUTE, flowOf: never });
  assert.equal(early[PR].armedBlockedSince, NOW, "nothing is asked of the host before then");
  assert.equal("armedBlockedSince" in await markedFrom(WAITING, stacked, { before: stamped, now: NOW + 16 * MINUTE }), false);
  const intoMain = await markedFrom(WAITING, ARMED_BLOCKED, { before: stamped, now: NOW + 16 * MINUTE });
  assert.equal(intoMain.armedBlockedSince, NOW, "into main it stays");
  const unknownBase = await markedHeads({ [PR]: WAITING }, { [PR]: stacked }, { before: stamped, now: NOW + 16 * MINUTE, flowOf: async () => null });
  assert.equal(unknownBase[PR].armedBlockedSince, NOW, "the card's count does the same");
});

test("HEY-693: a pull request held after its removals is no person's money, access or security matter, and its card says what it is", () => {
  const record: QueueHead = { head: HEAD, step: "held", removals: 3, jobs: ["runtime-browser (4)"], tests: [{ job: "runtime-browser (4)", name: "test_shuts_itself (m.C.test_shuts_itself)" }], note: "Held: removed from the merge queue 3 times, by test_shuts_itself (runtime-browser (4))." };
  const held = runWith({ ...STUCK, unmergedSince: NOW - 90 * MINUTE }, { queueHeads: { [PR]: record } });
  assert.equal(stuckForAnHourNote(held, NOW), null);
  assert.equal(mergeNote(held, NOW), null);
  assert.equal(queueNote(held), record.note, "the card's line of the queue");
  assert.doesNotMatch(reasonOf(held).line ?? "", /money, access or security|Approved, not merging/);
  assert.equal(runStatus(held), "not-merging");
  assert.equal(stuckForAnHourNote(runWith({ ...STUCK, unmergedSince: NOW - 90 * MINUTE }, { queueHeads: { [PR]: { ...record, head: "an older head" } } }), NOW), HOUR_NOTE, "a push since lifts the hold");
  assert.equal(stuckForAnHourNote(runWith({ ...STUCK, unmergedSince: NOW - 90 * MINUTE }, { queueHeads: { [PR]: { ...record, held: false } } }), NOW), HOUR_NOTE, "a label that could not be put on holds nothing");

  const [item] = notMergingItems([held], NOW);
  assert.match(item.reason, /^a11ign\/plugin #10: Held: removed from the merge queue 3 times, by test_shuts_itself \(runtime-browser \(4\)\)/);
  assert.doesNotMatch(item.reason, /money|Approved, not merging/);
  assert.equal(item.act, "no board action is needed: push to it, or end the hold with `release_pr` and a reason");
});
