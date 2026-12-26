// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the reads and writes are handed a stub `gh` that answers what GitHub answered for a11ign/announcement-emulator#18 (A11-232) on 2026-10-25; nothing here spawns `gh` or needs a token.
import { test } from "node:test";
import assert from "node:assert/strict";
import { corePolicy } from "../../../src/plugins/policy.ts";
import { GhFailure } from "../gh.ts";
import { HOLD_DESCRIPTION, HOLD_LABEL, LABEL_DESCRIPTION_MAX, isPullRequestHeld, readQueueFailure, isPullRequestReleased } from "./merge-queue.ts";
import { readPullFeedback } from "../pulls/pull-feedback.ts";
import type { GhAnswers, HoldStubOptions } from "./merge-queue.types.ts";
import { snapshotsHolding } from "../pulls/pull-snapshot-fixture.ts";

const REPO = "a11ign/announcement-emulator";
const URL = `https://github.com/${REPO}/pull/18`;
const HEAD = "c3f2b457e09fb02e0e46763028d538694c498674";
/** The merge groups the queue removed the pull request from, as the timeline's `beforeCommit` names them: each is the `head_sha` of one `merge_group` run. */
const GROUPS = ["3a79176dacf2b6c34571d8c490daf1cb946dee88", "a2aa4d8cc7e64b33c6946186251f6c881f8bced8", "79fda13836b308534d7d3672e7cc859d75bad1f3"];
const LAST_RUN = 40192667644;

/**
 * A timeline event of a removal from the merge queue.
 * @param createdAt when the removal happened
 * @param oid the merge group commit the pull request was removed from
 */
const removal = (createdAt: string, oid: string) =>
  ({ __typename: "RemovedFromMergeQueueEvent", createdAt, reason: "failed_checks", actor: { login: "github-merge-queue" }, beforeCommit: { oid } });
const RECORDED = [{ __typename: "PullRequestCommit" }, { __typename: "PullRequestCommit" }, { __typename: "PullRequestCommit" },
  removal("2026-10-25T11:59:08Z", GROUPS[0]), removal("2026-10-25T12:19:35Z", GROUPS[1]), removal("2026-10-25T12:21:15Z", GROUPS[2])];

/**
 * The queue part of the feedback read of the pull request, over a timeline and a queue entry.
 * @param nodes the timeline's items, or undefined when the host gave no timeline
 * @param entry the pull request's merge queue entry, or null when it is not queued
 */
async function queueOf(nodes: unknown, entry?: unknown) {
  const { feedback } = await read(nodes, entry);
  return feedback?.queue;
}

/**
 * The feedback read of the pull request, over a timeline and a queue entry.
 * @param nodes the timeline's items, or undefined when the host gave no timeline
 * @param entry the pull request's merge queue entry, or null when it is not queued
 */
async function read(nodes: unknown, entry: unknown = null) {
  const pr = { state: "OPEN", headRefOid: HEAD, mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", baseRefName: "main", mergeQueueEntry: entry,
    ...(nodes === undefined ? {} : { timelineItems: { nodes } }), files: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } }, reviews: { nodes: [] }, comments: { nodes: [] },
    reviewThreads: { nodes: [] }, commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: [] } } } }] } };
  const snapshots = snapshotsHolding({ number: 18, ...pr }, {}, REPO);
  const feedback = await readPullFeedback(URL, "worker-bot", { snapshots, policy: corePolicy() });
  return { feedback, snapshots };
}

test("A11-264: the removals since the head last moved are read from the pull request the watch already has, with their reason, actor and merge group", async () => {
  const { feedback, snapshots } = await read(RECORDED);
  assert.deepEqual(feedback?.queue, { queued: false, removals: [
    { at: Date.parse("2026-10-25T11:59:08Z"), reason: "failed_checks", actor: "github-merge-queue", groupCommit: GROUPS[0] },
    { at: Date.parse("2026-10-25T12:19:35Z"), reason: "failed_checks", actor: "github-merge-queue", groupCommit: GROUPS[1] },
    { at: Date.parse("2026-10-25T12:21:15Z"), reason: "failed_checks", actor: "github-merge-queue", groupCommit: GROUPS[2] },
  ] });
  assert.deepEqual(snapshots.reads.pulls.length, 1, "no read beyond the pull request the watch already has");
});

test("A11-264: a commit or a force-push ends the run of removals, so only the ones since the head last moved are listed", async () => {
  const pushed = async (type: string) => queueOf([...RECORDED, { __typename: type }]);
  assert.deepEqual(await pushed("PullRequestCommit"), { queued: false, removals: [] }, "a commit after the removals");
  assert.deepEqual(await pushed("HeadRefForcePushedEvent"), { queued: false, removals: [] }, "a force-push after them");
  const before = await queueOf([removal("2026-10-25T10:00:00Z", "f".repeat(40)), { __typename: "PullRequestCommit" }, ...RECORDED.slice(3)]);
  assert.equal(before?.removals.length, 3, "a removal before the last commit is not counted");
});

test("A11-264: a pull request in the queue now is queued, and an answer with no timeline says nothing of the queue, which is not no removals", async () => {
  const queued = await queueOf(RECORDED, { state: "QUEUED" });
  assert.equal(queued?.queued, true);
  const idle = await queueOf(RECORDED, null);
  assert.equal(idle?.queued, false);
  assert.equal(await queueOf(undefined), undefined, "no timeline: the host did not say");
  assert.deepEqual(await queueOf([]), { queued: false, removals: [] }, "an empty timeline is a host that said there were none");
});

test("A11-264: a removal keeps the host's own reason, a person's name as its actor, and no merge group when GitHub names none", async () => {
  const { feedback } = await read([{ __typename: "RemovedFromMergeQueueEvent", createdAt: "2026-10-25T13:00:00Z", reason: "manual", actor: { login: "a-person" }, beforeCommit: null },
    { __typename: "RemovedFromMergeQueueEvent", createdAt: "2026-10-25T13:05:00Z", reason: "merge_conflict", actor: null, beforeCommit: { oid: GROUPS[0] } }]);
  assert.deepEqual(feedback?.queue?.removals.map(({ reason, actor, groupCommit }) => [reason, actor, groupCommit]), [["manual", "a-person", null], ["merge_conflict", null, GROUPS[0]]]);
});

const RUNS = { workflow_runs: [{ id: LAST_RUN, html_url: `https://github.com/${REPO}/actions/runs/${LAST_RUN}`, conclusion: "failure", event: "merge_group", head_sha: GROUPS[2], name: "ci" }] };
const JOBS = { jobs: [
  { id: 121166812239, name: "middleware", conclusion: "failure", steps: [{ name: "Set up job", number: 1, conclusion: "success" }, { name: "Run pnpm install --frozen-lockfile", number: 5, conclusion: "success" },
    { name: "The Dependabot config is what the toolchain generates", number: 6, conclusion: "failure" }, { name: "Run pnpm run build", number: 7, conclusion: "skipped" }] },
  { id: 121166812419, name: "python", conclusion: "success", steps: [{ name: "Set up job", number: 1, conclusion: "success" }] },
  { id: 121166918201, name: "gate", conclusion: "failure", steps: [{ name: "Set up job", number: 1, conclusion: "success" }, { name: "Every job ran, and ran clean", number: 2, conclusion: "failure" }] },
] };

/**
 * A `gh` that answers the run and its jobs, and records each call.
 * @param answers what the run read and the jobs read answer with, each defaulting to the GitHub answer
 * @param answers.runs what the run read answers with
 * @param answers.jobs what the jobs read answers with
 */
function ghAnswering({ runs = RUNS, jobs = JOBS }: GhAnswers = {}) {
  const calls: string[][] = [];
  return { calls, gh: (arguments_: string[]) => { calls.push(arguments_); return JSON.stringify(arguments_[1].includes("/jobs") ? jobs : runs); } };
}

test("A11-264: the failing run is found by the merge group's commit, and every job of it that failed is listed with its first failing step", async () => {
  const { gh, calls } = ghAnswering();
  assert.deepEqual(readQueueFailure(URL, GROUPS[2], gh), { runId: LAST_RUN, runUrl: `https://github.com/${REPO}/actions/runs/${LAST_RUN}`, jobs: [
    { name: "middleware", step: "The Dependabot config is what the toolchain generates", detailsUrl: `https://github.com/${REPO}/actions/runs/${LAST_RUN}/job/121166812239` },
    { name: "gate", step: "Every job ran, and ran clean", detailsUrl: `https://github.com/${REPO}/actions/runs/${LAST_RUN}/job/121166918201` },
  ] });
  assert.deepEqual(calls, [["api", `repos/${REPO}/actions/runs?event=merge_group&head_sha=${GROUPS[2]}&per_page=100`], ["api", `repos/${REPO}/actions/runs/${LAST_RUN}/jobs?filter=latest&per_page=100`]]);
});

test("A11-264: a run that cannot be found, a commit that is no commit, an address that is no pull request and a refused read are null, never no failing job", async () => {
  assert.equal(readQueueFailure(URL, GROUPS[0], ghAnswering({ runs: { workflow_runs: [] } }).gh), null, "no run for that merge group");
  assert.equal(readQueueFailure(URL, GROUPS[2], ghAnswering({ runs: { message: "Not Found" } }).gh), null, "an answer of another shape");
  assert.equal(readQueueFailure(URL, GROUPS[2], ghAnswering({ jobs: { message: "Not Found" } }).gh), null, "jobs of another shape");
  const calls = ghAnswering();
  assert.equal(readQueueFailure(URL, "main", calls.gh), null, "a branch name is not a merge group's commit");
  assert.equal(readQueueFailure("https://github.com/a11ign/x/issues/3", GROUPS[2], calls.gh), null);
  assert.deepEqual(calls.calls, [], "and nothing was asked");
  assert.equal(readQueueFailure(URL, GROUPS[2], (arguments_) => { throw new GhFailure(arguments_, { status: 1, stdout: "", stderr: "gh: HTTP 403\n" }); }), null);
});

test("A11-264: a run that did not fail has no failing job, and a job that timed out is one", async () => {
  const passed = { workflow_runs: [{ ...RUNS.workflow_runs[0], conclusion: "success" }] };
  assert.deepEqual(readQueueFailure(URL, GROUPS[2], ghAnswering({ runs: passed }).gh)?.jobs, [], "the removal came from a run that did not fail: nothing is named");
  const timedOut = { jobs: [{ id: 5, name: "suite", conclusion: "timed_out", steps: [{ name: "Run pnpm test", number: 3, conclusion: "cancelled" }] }, { id: 6, name: "lint", conclusion: "cancelled", steps: [] }] };
  assert.deepEqual(readQueueFailure(URL, GROUPS[2], ghAnswering({ jobs: timedOut }).gh)?.jobs.map(({ name, step }) => [name, step]), [["suite", null]], "a cancelled job is not a failure, and a job with no failing step has none named");
});

/**
 * A `gh` that answers a pull request neither armed nor queued, and an empty list for every other call: the label never lands, so the hold reads back false.
 * @param arguments_ the arguments the call was made with
 */
const ignored = (arguments_: string[]) => (arguments_[1] === "graphql" ? JSON.stringify({ id: "PR_18", autoMergeRequest: null, mergeQueueEntry: null }) : "[]");

/**
 * What a call of the hold is, by its arguments: a label, a disarm, a dequeue, or null for any other call.
 * @param arguments_ the arguments the call was made with
 */
const whatOf = (arguments_: string[]): string | null => {
  if (arguments_.includes("POST")) return "label";
  if (arguments_.includes("--disable-auto")) return "disarm";
  if (arguments_.some((argument) => argument.includes("dequeuePullRequest"))) return "dequeue";
  return null;
};

/**
 * A `gh` for the hold: the labels it keeps are what the read-back lists, and each call is recorded.
 * @param over the starting state and what GitHub does
 * @param over.refuse the error a call gets, or null when it succeeds
 * @param over.armed whether the pull request starts in auto-merge
 * @param over.queued whether the pull request starts in the merge queue
 * @param over.stays whether a disable or a dequeue leaves the pull request where it was
 */
function labelling(over: HoldStubOptions = {}) {
  const labels: string[] = [];
  const state = { id: "PR_18", autoMergeRequest: over.armed === true ? { enabledAt: "t" } : null, mergeQueueEntry: over.queued === true ? { state: "QUEUED" } : null };
  const calls: string[][] = [];
  const gh = (arguments_: string[]) => {
    calls.push(arguments_);
    const refused = over.refuse?.(arguments_) ?? null;
    if (refused !== null) throw new GhFailure(arguments_, { status: 1, stdout: "", stderr: refused });
    const isStays = over.stays === true;
    if (arguments_.includes("--disable-auto")) return isStays ? "" : ((state.autoMergeRequest = null), "");
    if (arguments_.some((argument) => argument.includes("dequeuePullRequest"))) return isStays ? "{}" : ((state.mergeQueueEntry = null), "{}");
    if (arguments_[1] === "graphql") return JSON.stringify(state);
    if (arguments_[0] === "api" && arguments_.includes("POST")) labels.push(HOLD_LABEL);
    if (arguments_[0] === "api" && arguments_.includes("DELETE")) labels.length = 0;
    return arguments_[0] === "api" && arguments_.length === 2 ? JSON.stringify(labels.map((name) => ({ name }))) : "[]";
  };
  return { gh, calls, labels };
}

test("A11-465: the hold label's description is within GitHub's 100-character cap, so `gh label create` is not refused with HTTP 422", () => {
  assert.ok(HOLD_DESCRIPTION.length <= LABEL_DESCRIPTION_MAX, `${HOLD_DESCRIPTION.length} characters`);
});

test("A11-264: the hold makes the label first, puts it on the pull request, and reads the labels back", async () => {
  const { gh, calls, labels } = labelling();
  assert.equal(isPullRequestHeld(URL, gh), true);
  assert.deepEqual(calls, [
    ["label", "create", "hold:board", "--force", "--description", calls[0][5], "--color", "d93f0b", "-R", REPO],
    ["api", "-X", "POST", `repos/${REPO}/issues/18/labels`, "-f", "labels[]=hold:board"],
    calls[2],
    ["api", `repos/${REPO}/issues/18/labels?per_page=100`],
    calls[2],
  ]);
  assert.ok(calls[2].includes("n=18") && calls[2].some((argument) => argument.includes("autoMergeRequest")), "the arm state is read before and after");
  assert.equal(calls[0][5], HOLD_DESCRIPTION);
  assert.match(calls[0][5], /a round is due, a person holds it, or the queue removed it 3 times/);
  assert.deepEqual(labels, ["hold:board"]);
});

test("HEY-305: the hold puts the label on first, then turns auto-merge off, then takes the pull request out of the queue", () => {
  const { gh, calls } = labelling({ armed: true, queued: true });
  assert.equal(isPullRequestHeld(URL, gh), true);
  const what = calls.map(whatOf).filter((each) => each !== null);
  assert.deepEqual(what, ["label", "disarm", "dequeue"]);
  assert.ok(calls.some((arguments_) => arguments_.includes("id=PR_18")), "the dequeue names the pull request by its node id");
});

test("HEY-305: a hold is not done while the pull request is still armed or queued", () => {
  assert.equal(isPullRequestHeld(URL, labelling({ armed: true, stays: true }).gh), false);
  assert.equal(isPullRequestHeld(URL, labelling({ queued: true, stays: true }).gh), false);
});

test("A11-264: lifting the hold deletes the label from the pull request, reads back, and counts a label that is not there as done", async () => {
  const { gh, calls } = labelling();
  isPullRequestHeld(URL, gh);
  calls.length = 0;
  assert.equal(isPullRequestReleased(URL, gh), true);
  assert.deepEqual(calls, [["api", "-X", "DELETE", `repos/${REPO}/issues/18/labels/hold%3Aboard`], ["api", `repos/${REPO}/issues/18/labels?per_page=100`]]);
  const gone = labelling({ refuse: (arguments_) => (arguments_.includes("DELETE") ? "gh: Label does not exist (HTTP 404)\n" : null) });
  assert.equal(isPullRequestReleased(URL, gone.gh), true, "a label that was never on is off");
});

test("A11-264: a hold GitHub refuses throws in GitHub's first line, and a label that is not as asked on read-back is false", async () => {
  const refused = labelling({ refuse: (arguments_) => (arguments_.includes("POST") ? "gh: Resource not accessible by integration (HTTP 403)\nsecond line\n" : null) });
  assert.throws(() => isPullRequestHeld(URL, refused.gh), { message: "gh: Resource not accessible by integration (HTTP 403)" });
  const stuck = labelling({ refuse: (arguments_) => (arguments_.includes("DELETE") ? "gh: Server Error (HTTP 500)\n" : null) });
  assert.throws(() => isPullRequestReleased(URL, stuck.gh), { message: "gh: Server Error (HTTP 500)" }, "a delete that fails for another reason than a missing label is a refusal");
  assert.equal(isPullRequestHeld(URL, ignored), false, "the POST went through but the label is not on the pull request");
  assert.throws(() => isPullRequestHeld("https://github.com/a11ign/x/issues/3", labelling().gh), /is not a GitHub pull request address/);
});
