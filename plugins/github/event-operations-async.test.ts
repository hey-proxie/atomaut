import assert from "node:assert/strict";
import { test } from "node:test";

import { corePolicy } from "../../src/plugins/handed-to-plugins/policy.ts";
import type { CodeHostPolicy } from "../../src/plugins/manifest/code-host-policy.types.ts";
import { ServiceUnavailableError } from "../../src/ticket-mode/outside-calls/outside-client/service-unavailable.ts";
import { readCheckLog, readCheckLogAsync, rerunFailedChecks, rerunFailedChecksAsync } from "./checks/check-runs.ts";
import { readDefaultBranchRed, readDefaultBranchRedAsync } from "./checks/default-branch-checks.ts";
import { readClosedWork, readClosedWorkAsync } from "./closed-work.ts";
import type { AsyncOperation, FailedSay, FailingReport, FileList, JobCounts, JobNames, RepositoryNames, Run, SameOverForms, Say, Script, SettledOnly, SettledRefusal, StatusOnly, SyncOperation } from "./event-operations-async.types.ts";
import { GhFailureError } from "./gh.ts";
import type { AsyncGh, Gh } from "./index.types.ts";
import { readRepositoryFlows, readRepositoryFlowsAsync } from "./merge-flow/merge-flow/listed-repositories.ts";
import { readOrganisationFlows, readOrganisationFlowsAsync } from "./merge-flow/merge-flow/organisation.ts";
import { isPullRequestHeld, isPullRequestHeldAsync, isPullRequestReleased, isPullRequestReleasedAsync } from "./merge-flow/merge-queue.ts";
import { readQueueFailure, readQueueFailureAsync } from "./merge-flow/merge-queue/queue-failure.ts";
import { updateBranch, updateBranchAsync } from "./merge-flow/update-branch.ts";
import { closePull, closePullAsync, commentOnPull, commentOnPullAsync } from "./pulls/close-pull.ts";
import { pullsNaming, pullsNamingAsync } from "./pulls/ticket-pulls.ts";
import { requestStackMerge, requestStackMergeAsync, stackMergeFactsOf, stackMergeFactsOfAsync } from "./stack/stack-merge.ts";
import { readCiRun, readCiRunAsync } from "./workflow-runs/ci-run.ts";
import { rerunRuns, rerunRunsAsync } from "./workflow-runs/rerun-runs.ts";

const failureOf = (arguments_: readonly string[], say: FailedSay): GhFailureError => new GhFailureError(arguments_, { status: 1, stdout: "", stderr: say.fail });

const syncGh = (script: Script, calls: string[]): Gh => (arguments_) => {
  calls.push(arguments_.join(" "));
  const say = script(arguments_);
  if (typeof say !== "string") throw failureOf(arguments_, say);
  return say;
};

const asyncGh = (script: Script, calls: string[]): AsyncGh => (arguments_) => {
  calls.push(arguments_.join(" "));
  const say = script(arguments_);
  return typeof say === "string" ? Promise.resolve(say) : Promise.reject(failureOf(arguments_, say));
};

/**
 * Asserts that the two forms made the same calls and gave the same answer over `script`, and that the call was worth comparing: at least `atLeast` calls were made.
 * The sync and async forms keep their own unit tests; this check is what holds the two to one another, for the success and for each refusal or `null`.
 * @param script the canned `gh`, which answers each call
 * @param options the two forms and the fewest calls to compare, each named below
 * @param options.sync the sync form, given a `gh`
 * @param options.asynchronous the async form, given an async `gh`
 * @param options.atLeast the fewest `gh` calls the comparison must have seen
 */
async function assertSameOver(script: Script, { sync, asynchronous, atLeast = 1 }: SameOverForms): Promise<Run> {
  const expected = ranSync(script, sync);
  const actual = await ranAsync(script, asynchronous);
  assert.deepEqual(actual, expected, "the async form made the same calls in the same order, and answered the same");
  assert.ok(expected.calls.length >= atLeast, `at least ${atLeast} gh call(s) were compared, saw ${expected.calls.length}`);
  return expected;
}

/**
 * Runs the async form over the same `script` and answers what it did.
 * @param script the canned `gh`, which answers each call
 * @param operation the async form, given an async `gh`
 */
async function ranAsync(script: Script, operation: AsyncOperation): Promise<Run> {
  const calls: string[] = [];
  try {
    return { calls, value: await operation(asyncGh(script, calls)) };
  } catch (error) {
    return { calls, threw: (error as Error).message };
  }
}

/**
 * Runs the sync form over `script` and answers what it did.
 * @param script the canned `gh`, which answers each call
 * @param operation the sync form, given a `gh`
 */
function ranSync(script: Script, operation: SyncOperation): Run {
  const calls: string[] = [];
  try {
    return { calls, value: operation(syncGh(script, calls)) };
  } catch (error) {
    return { calls, threw: (error as Error).message };
  }
}

const PULL = "https://github.com/owner/repo/pull/7";
const REFUSED: Say = { fail: "HTTP 403: Resource not accessible by integration\nsecond line" };
const NOT_FOUND: Say = { fail: "gh: Not Found (HTTP 404)" };
const SHA = "a".repeat(40);

const RUNS = JSON.stringify({ workflow_runs: [{ id: 11, html_url: "https://github.com/owner/repo/actions/runs/11", conclusion: "failure" }, { id: 12, html_url: "https://github.com/owner/repo/actions/runs/12", conclusion: "success" }, { id: 13, html_url: "https://github.com/owner/repo/actions/runs/13", conclusion: "timed_out" }] });
const JOBS = (id: number) => JSON.stringify({ jobs: [{ id: id * 10, name: `job ${id}`, conclusion: "failure", steps: [{ name: "late", conclusion: "failure", number: 3 }, { name: "early", conclusion: "failure", number: 2 }] }, { id: id * 10 + 1, name: "fine", conclusion: "success" }] });

function queueScript(overrides: Partial<Record<"runs" | "jobs", Say>> = {}): Script {
  return (arguments_) => {
    const call = arguments_.join(" ");
    if (call.includes("/actions/runs?event=merge_group")) return overrides.runs ?? RUNS;
    const run = /actions\/runs\/(\d+)\/jobs/.exec(call);
    if (run !== null) return overrides.jobs ?? JOBS(Number(run[1]));
    throw new Error(`unscripted: ${call}`);
  };
}

test("A11-395: readQueueFailureAsync reads the merge group's runs and each failed run's jobs, one run at a time, as readQueueFailure does", async () => {
  const run = await assertSameOver(queueScript(), { sync: (gh) => readQueueFailure(PULL, SHA, gh), asynchronous: (gh) => readQueueFailureAsync(PULL, SHA, gh), atLeast: 3 });
  assert.deepEqual((run.value as JobNames).jobs.map((job) => job.name), ["job 11", "job 13"], "the failed runs' failed jobs, in order");
});

test("A11-395: readQueueFailureAsync answers null where readQueueFailure does: no pull request, no commit, no run, a refused read, a shape it does not know", async () => {
  await assertSameOver(queueScript(), { sync: (gh) => readQueueFailure("https://example.com/x", SHA, gh), asynchronous: (gh) => readQueueFailureAsync("https://example.com/x", SHA, gh), atLeast: 0 });
  await assertSameOver(queueScript(), { sync: (gh) => readQueueFailure(PULL, "not-a-commit", gh), asynchronous: (gh) => readQueueFailureAsync(PULL, "not-a-commit", gh), atLeast: 0 });
  await assertSameOver(queueScript({ runs: JSON.stringify({ workflow_runs: [] }) }), { sync: (gh) => readQueueFailure(PULL, SHA, gh), asynchronous: (gh) => readQueueFailureAsync(PULL, SHA, gh) });
  await assertSameOver(queueScript({ runs: REFUSED }), { sync: (gh) => readQueueFailure(PULL, SHA, gh), asynchronous: (gh) => readQueueFailureAsync(PULL, SHA, gh) });
  const jobsRefused = await assertSameOver(queueScript({ jobs: REFUSED }), { sync: (gh) => readQueueFailure(PULL, SHA, gh), asynchronous: (gh) => readQueueFailureAsync(PULL, SHA, gh), atLeast: 2 });
  assert.equal(jobsRefused.value, null, "a refused read of the jobs is no reading of the failure");
  await assertSameOver(queueScript({ jobs: JSON.stringify({ jobs: "none" }) }), { sync: (gh) => readQueueFailure(PULL, SHA, gh), asynchronous: (gh) => readQueueFailureAsync(PULL, SHA, gh), atLeast: 2 });
});

function holdScript(overrides: Partial<Record<"label" | "put" | "delete", Say>> = {}, labels: readonly string[] = ["hold:board"]): Script {
  return (arguments_) => {
    const call = arguments_.join(" ");
    if (call.startsWith("label create")) return overrides.label ?? "";
    if (call.startsWith("api graphql")) return JSON.stringify({ id: "PR_1", autoMergeRequest: null, mergeQueueEntry: null });
    if (call.includes("-X POST")) return overrides.put ?? "[]";
    if (call.includes("-X DELETE")) return overrides.delete ?? "";
    if (call.includes("/labels?per_page")) return JSON.stringify(labels.map((name) => ({ name })));
    throw new Error(`unscripted: ${call}`);
  };
}

test("A11-395: holdPullRequestAsync makes the label, puts it on and reads the labels back, as holdPullRequest does", async () => {
  const held = await assertSameOver(holdScript(), { sync: (gh) => isPullRequestHeld(PULL, gh), asynchronous: (gh) => isPullRequestHeldAsync(PULL, gh), atLeast: 5 });
  assert.equal(held.value, true);
  const missing = await assertSameOver(holdScript({}, ["other"]), { sync: (gh) => isPullRequestHeld(PULL, gh), asynchronous: (gh) => isPullRequestHeldAsync(PULL, gh), atLeast: 5 });
  assert.equal(missing.value, false, "labels that do not include the hold read as not held");
});

test("A11-395: holdPullRequestAsync throws GitHub's first line for a refusal, and for an address that is no pull request, as holdPullRequest does", async () => {
  const refused = await assertSameOver(holdScript({ label: REFUSED }), { sync: (gh) => isPullRequestHeld(PULL, gh), asynchronous: (gh) => isPullRequestHeldAsync(PULL, gh) });
  assert.equal(refused.threw, "HTTP 403: Resource not accessible by integration");
  assert.deepEqual(refused.calls.length, 1, "the label is not put on after the label could not be made");
  const address = await assertSameOver(holdScript(), { sync: (gh) => isPullRequestHeld("https://example.com/x", gh), asynchronous: (gh) => isPullRequestHeldAsync("https://example.com/x", gh), atLeast: 0 });
  assert.match(address.threw ?? "", /is not a GitHub pull request address/);
});

test("A11-395: releasePullRequestAsync takes the label off, finds it already gone as a label that is off, and throws any other refusal, as releasePullRequest does", async () => {
  const lifted = await assertSameOver(holdScript({}, []), { sync: (gh) => isPullRequestReleased(PULL, gh), asynchronous: (gh) => isPullRequestReleasedAsync(PULL, gh), atLeast: 2 });
  assert.equal(lifted.value, true);
  const gone = await assertSameOver(holdScript({ delete: NOT_FOUND }, []), { sync: (gh) => isPullRequestReleased(PULL, gh), asynchronous: (gh) => isPullRequestReleasedAsync(PULL, gh), atLeast: 2 });
  assert.equal(gone.value, true, "a label GitHub says is not there is a label that is off");
  const stays = await assertSameOver(holdScript({}, ["hold:board"]), { sync: (gh) => isPullRequestReleased(PULL, gh), asynchronous: (gh) => isPullRequestReleasedAsync(PULL, gh), atLeast: 2 });
  assert.equal(stays.value, false, "labels that still hold it read as not lifted");
  const refused = await assertSameOver(holdScript({ delete: REFUSED }), { sync: (gh) => isPullRequestReleased(PULL, gh), asynchronous: (gh) => isPullRequestReleasedAsync(PULL, gh) });
  assert.equal(refused.threw, "HTTP 403: Resource not accessible by integration");
});

const POLICY: CodeHostPolicy = corePolicy(() => ({ fields: "headRefOid,reviews", trustOf: () => "inside", settledOf: () => true, unrequiredRedOf: () => [] }));
const MAIN = (nodes: unknown[]) => JSON.stringify({ data: { repository: { defaultBranchRef: { name: "main", target: { __typename: "Commit", oid: SHA, statusCheckRollup: { contexts: { nodes } } } } } } });
const CHECKS = [
  { __typename: "CheckRun", name: "build", conclusion: "FAILURE", startedAt: "2026-10-29T10:00:00Z", completedAt: "2026-10-29T10:05:00Z", detailsUrl: "https://github.com/owner/repo/actions/runs/1/job/2" },
  { __typename: "CheckRun", name: "lint", conclusion: "SUCCESS", startedAt: "2026-10-29T10:00:00Z", completedAt: "2026-10-29T10:01:00Z", detailsUrl: "https://github.com/owner/repo/actions/runs/1/job/3" },
];

test("A11-395: readDefaultBranchRedAsync reads the head of the default branch once and answers what readDefaultBranchRed does", async () => {
  const red = await assertSameOver(() => MAIN(CHECKS), { sync: (gh) => readDefaultBranchRed("owner/repo", gh, POLICY), asynchronous: (gh) => readDefaultBranchRedAsync("owner/repo", gh, POLICY) });
  assert.deepEqual((red.value as FailingReport).failing, ["build"]);
  await assertSameOver(() => MAIN([]), { sync: (gh) => readDefaultBranchRed("owner/repo", gh, POLICY), asynchronous: (gh) => readDefaultBranchRedAsync("owner/repo", gh, POLICY) });
});

test("A11-395: readDefaultBranchRedAsync answers null where readDefaultBranchRed does: not owner/name, a refusal, no branch, a shape it does not know", async () => {
  await assertSameOver(() => MAIN(CHECKS), { sync: (gh) => readDefaultBranchRed("no-slash", gh, POLICY), asynchronous: (gh) => readDefaultBranchRedAsync("no-slash", gh, POLICY), atLeast: 0 });
  await assertSameOver(() => REFUSED, { sync: (gh) => readDefaultBranchRed("owner/repo", gh, POLICY), asynchronous: (gh) => readDefaultBranchRedAsync("owner/repo", gh, POLICY) });
  await assertSameOver(() => JSON.stringify({ data: { repository: { defaultBranchRef: null } } }), { sync: (gh) => readDefaultBranchRed("owner/repo", gh, POLICY), asynchronous: (gh) => readDefaultBranchRedAsync("owner/repo", gh, POLICY) });
  await assertSameOver(() => "not json", { sync: (gh) => readDefaultBranchRed("owner/repo", gh, POLICY), asynchronous: (gh) => readDefaultBranchRedAsync("owner/repo", gh, POLICY) });
});

const NODE = (name: string, over: Record<string, unknown> = {}) => ({ name, isArchived: false, autoMergeAllowed: true, isPrivate: false, defaultBranchRef: { name: "main" }, object: { __typename: "Blob" }, bot: null, rulesets: { nodes: [] }, ...over });
const PAGE = (nodes: unknown[], next: string | null) => JSON.stringify({ data: { organization: { repositories: { pageInfo: { hasNextPage: next !== null, endCursor: next }, nodes } } } });
const pagesAfterC1: Script = (arguments_) => (arguments_.join(" ").includes('after: "c1"') ? PAGE([NODE("two", { isArchived: true })], null) : PAGE([NODE("one")], "c1"));
const pagesAfterEnd: Script = (arguments_) => (arguments_.join(" ").includes('after: "end"') ? PAGE([NODE("two")], null) : PAGE([NODE("one")], "end"));
const repositoryAnswers: Script = () => JSON.stringify({ data: { r0: NODE("one"), r1: null } });

test("A11-395: readOrganisationFlowsAsync lists an organisation page by page, as readOrganisationFlows does", async () => {
  const listed = await assertSameOver(pagesAfterC1, { sync: (gh) => readOrganisationFlows("owner", gh), asynchronous: (gh) => readOrganisationFlowsAsync("owner", gh), atLeast: 2 });
  assert.deepEqual((listed.value as RepositoryNames).map(({ repository }) => repository), ["owner/one", "owner/two"]);
});

test("A11-395: a cursor that happens to read 'end' is a cursor: both forms go on to the next page", async () => {
  const listed = await assertSameOver(pagesAfterEnd, { sync: (gh) => readOrganisationFlows("owner", gh), asynchronous: (gh) => readOrganisationFlowsAsync("owner", gh), atLeast: 2 });
  assert.deepEqual((listed.value as RepositoryNames).map(({ repository }) => repository), ["owner/one", "owner/two"]);
});

test("A11-395: readOrganisationFlowsAsync answers 'not an organisation' and null where readOrganisationFlows does", async () => {
  const person: Say = JSON.stringify({ data: { organization: null } });
  const notOrganisation = await assertSameOver(() => person, { sync: (gh) => readOrganisationFlows("owner", gh), asynchronous: (gh) => readOrganisationFlowsAsync("owner", gh) });
  assert.equal(notOrganisation.value, "not an organisation");
  await assertSameOver(() => ({ fail: "HTTP 502" }), { sync: (gh) => readOrganisationFlows("owner", gh), asynchronous: (gh) => readOrganisationFlowsAsync("owner", gh) });
  await assertSameOver(() => PAGE([{ isArchived: false }], null), { sync: (gh) => readOrganisationFlows("owner", gh), asynchronous: (gh) => readOrganisationFlowsAsync("owner", gh) });
  await assertSameOver(() => PAGE([NODE("one")], "c1"), { sync: (gh) => readOrganisationFlows("owner", gh), asynchronous: (gh) => readOrganisationFlowsAsync("owner", gh), atLeast: 5 });
  await assertSameOver(() => "{}", { sync: (gh) => readOrganisationFlows("a/b", gh), asynchronous: (gh) => readOrganisationFlowsAsync("a/b", gh), atLeast: 0 });
});

test("A11-395: readRepositoryFlowsAsync reads the named repositories in one call, as readRepositoryFlows does", async () => {
  const flows = await assertSameOver(repositoryAnswers, { sync: (gh) => readRepositoryFlows(["owner/one", "owner/two", "not-named"], gh), asynchronous: (gh) => readRepositoryFlowsAsync(["owner/one", "owner/two", "not-named"], gh) });
  assert.equal(flows.calls.length, 1);
  assert.equal((flows.value as Record<string, unknown>)["owner/two"], null);
  await assertSameOver(() => REFUSED, { sync: (gh) => readRepositoryFlows(["owner/one"], gh), asynchronous: (gh) => readRepositoryFlowsAsync(["owner/one"], gh) });
  await assertSameOver(() => REFUSED, { sync: (gh) => readRepositoryFlows(["no-slash"], gh), asynchronous: (gh) => readRepositoryFlowsAsync(["no-slash"], gh), atLeast: 0 });
});

const CLOSED = JSON.stringify({ number: 7, state: "CLOSED", baseRefName: "main", headRefName: "feature", headRefOid: SHA });
const COMPARE = 'T 2\nC {"sha":"s1","subject":"one"}\nC {"sha":"s2","subject":"two"}\nF "a.ts"\nF "b.ts"\n';

function closedScript(overrides: Partial<Record<"pull" | "compare", Say>> = {}): Script {
  return (arguments_) => (arguments_[0] === "pr" ? overrides.pull ?? CLOSED : overrides.compare ?? COMPARE);
}

test("A11-395: readClosedWorkAsync reads the pull request, then the compare against its head commit, as readClosedWork does", async () => {
  const work = await assertSameOver(closedScript(), { sync: (gh) => readClosedWork(PULL, gh), asynchronous: (gh) => readClosedWorkAsync(PULL, gh), atLeast: 2 });
  assert.deepEqual((work.value as FileList).files, ["a.ts", "b.ts"]);
  await assertSameOver(closedScript({ compare: "T 0\n" }), { sync: (gh) => readClosedWork(PULL, gh), asynchronous: (gh) => readClosedWorkAsync(PULL, gh), atLeast: 2 });
});

test("A11-395: readClosedWorkAsync answers null where readClosedWork does: an open pull request, a compare cut short, a refusal, a line it cannot read, a stray address", async () => {
  const openPull = closedScript({ pull: JSON.stringify({ ...JSON.parse(CLOSED), state: "OPEN" }) });
  await assertSameOver(openPull, { sync: (gh) => readClosedWork(PULL, gh), asynchronous: (gh) => readClosedWorkAsync(PULL, gh) });
  await assertSameOver(closedScript({ compare: "T 3\nC {\"sha\":\"s1\",\"subject\":\"one\"}\n" }), { sync: (gh) => readClosedWork(PULL, gh), asynchronous: (gh) => readClosedWorkAsync(PULL, gh), atLeast: 2 });
  await assertSameOver(closedScript({ pull: REFUSED }), { sync: (gh) => readClosedWork(PULL, gh), asynchronous: (gh) => readClosedWorkAsync(PULL, gh) });
  await assertSameOver(closedScript({ compare: REFUSED }), { sync: (gh) => readClosedWork(PULL, gh), asynchronous: (gh) => readClosedWorkAsync(PULL, gh), atLeast: 2 });
  await assertSameOver(closedScript({ compare: "X what\n" }), { sync: (gh) => readClosedWork(PULL, gh), asynchronous: (gh) => readClosedWorkAsync(PULL, gh), atLeast: 2 });
  await assertSameOver(closedScript(), { sync: (gh) => readClosedWork("https://example.com/x", gh), asynchronous: (gh) => readClosedWorkAsync("https://example.com/x", gh), atLeast: 0 });
});

const FOUND = (title: string, body: string, state = "open") => ({ url: `https://github.com/owner/repo/pull/${title.length}`, repository: { nameWithOwner: "owner/repo" }, state, title, body });
const pullSearchAnswer: Script = () => JSON.stringify([FOUND("fix A11-395", ""), FOUND("A11-3950 other", "", "merged"), FOUND("unrelated", "Refs a11-395 in the body", "closed")]);

test("A11-395: pullsNamingAsync searches once and narrows to the pull requests that name the key, as pullsNaming does", async () => {
  const found = await assertSameOver(pullSearchAnswer, { sync: (gh) => pullsNaming("A11-395", ["owner/repo", "owner/other"], gh), asynchronous: (gh) => pullsNamingAsync("A11-395", ["owner/repo", "owner/other"], gh) });
  assert.equal((found.value as unknown[]).length, 2, "a longer key is not the key");
  const none = await assertSameOver(pullSearchAnswer, { sync: (gh) => pullsNaming("A11-395", [], gh), asynchronous: (gh) => pullsNamingAsync("A11-395", [], gh), atLeast: 0 });
  assert.deepEqual(none.value, []);
});

test("A11-395: pullsNamingAsync answers null where pullsNaming does: a refusal, a list at the limit, a state it does not know, an answer that is no list", async () => {
  await assertSameOver(() => REFUSED, { sync: (gh) => pullsNaming("A11-395", ["owner/repo"], gh), asynchronous: (gh) => pullsNamingAsync("A11-395", ["owner/repo"], gh) });
  await assertSameOver(() => JSON.stringify(Array.from({ length: 100 }, (_, n) => FOUND(`A11-395 ${n}`, ""))), { sync: (gh) => pullsNaming("A11-395", ["owner/repo"], gh), asynchronous: (gh) => pullsNamingAsync("A11-395", ["owner/repo"], gh) });
  await assertSameOver(() => JSON.stringify([FOUND("A11-395", "", "draft")]), { sync: (gh) => pullsNaming("A11-395", ["owner/repo"], gh), asynchronous: (gh) => pullsNamingAsync("A11-395", ["owner/repo"], gh) });
  await assertSameOver(() => "{}", { sync: (gh) => pullsNaming("A11-395", ["owner/repo"], gh), asynchronous: (gh) => pullsNamingAsync("A11-395", ["owner/repo"], gh) });
});

const STACK_PULL = (over: Record<string, unknown> = {}) => JSON.stringify({ stack: { number: 3 }, base: { ref: "feature/base", repo: { default_branch: "main" } }, head: { sha: SHA }, ...over });
const REFUSAL_COMMENT = JSON.stringify(`<!-- agent-org:stack-merge head=${SHA} -->\nGitHub refused the stack merge of #7: not mergeable`);

function stackScript(pull: Say, armed: Say = JSON.stringify({ merged: false, autoMergeRequest: null, mergeQueueEntry: null }), comments: Say = `${REFUSAL_COMMENT}\n`): Script {
  return (arguments_) => (arguments_.includes("graphql") ? armed : (arguments_.some((argument) => argument.endsWith("/comments")) ? comments : pull));
}

test("A11-395: stackMergeFactsOfAsync reads a stacked, open pull request's queue seat and arm bot comments in the order stackMergeFactsOf does", async () => {
  const open = await assertSameOver(stackScript(STACK_PULL()), { sync: (gh) => stackMergeFactsOf(PULL, gh), asynchronous: (gh) => stackMergeFactsOfAsync(PULL, gh), atLeast: 3 });
  assert.deepEqual((open.value as SettledRefusal).refusal, { head: SHA, reason: "not mergeable" });
  const queued = await assertSameOver(stackScript(STACK_PULL(), JSON.stringify({ merged: false, mergeQueueEntry: { state: "QUEUED" } }), ""), { sync: (gh) => stackMergeFactsOf(PULL, gh), asynchronous: (gh) => stackMergeFactsOfAsync(PULL, gh), atLeast: 3 });
  assert.equal((queued.value as SettledOnly).settled, "queued");
});

test("A11-395: stackMergeFactsOfAsync stops reading where stackMergeFactsOf does: a pull request that is merged, one not in a stack, one the queue says is merged", async () => {
  const merged = await assertSameOver(stackScript(STACK_PULL({ merged: true })), { sync: (gh) => stackMergeFactsOf(PULL, gh), asynchronous: (gh) => stackMergeFactsOfAsync(PULL, gh), atLeast: 1 });
  assert.equal(merged.calls.length, 1);
  const alone = await assertSameOver(stackScript(STACK_PULL({ stack: null })), { sync: (gh) => stackMergeFactsOf(PULL, gh), asynchronous: (gh) => stackMergeFactsOfAsync(PULL, gh), atLeast: 1 });
  assert.equal(alone.calls.length, 1);
  const landed = await assertSameOver(stackScript(STACK_PULL(), JSON.stringify({ merged: true })), { sync: (gh) => stackMergeFactsOf(PULL, gh), asynchronous: (gh) => stackMergeFactsOfAsync(PULL, gh), atLeast: 2 });
  assert.deepEqual([landed.calls.length, (landed.value as SettledOnly).settled], [2, "merged"], "the comments are not read of a pull request the queue merged");
});

test("A11-395: stackMergeFactsOfAsync answers null where stackMergeFactsOf does: a refusal at any of the three reads, an answer that names no base, a stray address", async () => {
  await assertSameOver(stackScript(REFUSED), { sync: (gh) => stackMergeFactsOf(PULL, gh), asynchronous: (gh) => stackMergeFactsOfAsync(PULL, gh) });
  await assertSameOver(stackScript(STACK_PULL(), REFUSED), { sync: (gh) => stackMergeFactsOf(PULL, gh), asynchronous: (gh) => stackMergeFactsOfAsync(PULL, gh), atLeast: 2 });
  await assertSameOver(stackScript(STACK_PULL(), undefined, REFUSED), { sync: (gh) => stackMergeFactsOf(PULL, gh), asynchronous: (gh) => stackMergeFactsOfAsync(PULL, gh), atLeast: 3 });
  await assertSameOver(stackScript(STACK_PULL(), "null"), { sync: (gh) => stackMergeFactsOf(PULL, gh), asynchronous: (gh) => stackMergeFactsOfAsync(PULL, gh), atLeast: 2 });
  await assertSameOver(stackScript(JSON.stringify({ stack: null })), { sync: (gh) => stackMergeFactsOf(PULL, gh), asynchronous: (gh) => stackMergeFactsOfAsync(PULL, gh) });
  await assertSameOver(stackScript(STACK_PULL()), { sync: (gh) => stackMergeFactsOf("https://example.com/x", gh), asynchronous: (gh) => stackMergeFactsOfAsync("https://example.com/x", gh), atLeast: 0 });
});

test("A11-395: requestStackMergeAsync dispatches the arm bot's job, and throws GitHub's first line for a refusal, as requestStackMerge does", async () => {
  const request = { repo: "owner/repo", number: 7 };
  await assertSameOver(() => "", { sync: (gh) => requestStackMerge(request, gh), asynchronous: (gh) => requestStackMergeAsync(request, gh) });
  const refused = await assertSameOver(() => REFUSED, { sync: (gh) => requestStackMerge(request, gh), asynchronous: (gh) => requestStackMergeAsync(request, gh) });
  assert.equal(refused.threw, "HTTP 403: Resource not accessible by integration");
});

const RUN = (over: Record<string, unknown> = {}) => JSON.stringify({ status: "completed", conclusion: "success", url: "https://github.com/owner/repo/actions/runs/9", name: "ci", jobs: [{ status: "completed" }, { status: "in_progress" }], ...over });

test("A11-395: readCiRunAsync reads a run and answers null where readCiRun does", async () => {
  const done = await assertSameOver(() => RUN(), { sync: (gh) => readCiRun("owner/repo", 9, gh), asynchronous: (gh) => readCiRunAsync("owner/repo", 9, gh) });
  assert.deepEqual((done.value as JobCounts).jobs, { done: 1, total: 2 });
  const waiting = await assertSameOver(() => RUN({ status: "waiting", conclusion: "" }), { sync: (gh) => readCiRun("owner/repo", 9, gh), asynchronous: (gh) => readCiRunAsync("owner/repo", 9, gh) });
  assert.equal((waiting.value as StatusOnly).status, "queued");
  await assertSameOver(() => RUN({ status: "completed", conclusion: "" }), { sync: (gh) => readCiRun("owner/repo", 9, gh), asynchronous: (gh) => readCiRunAsync("owner/repo", 9, gh) });
  await assertSameOver(() => RUN({ status: "strange" }), { sync: (gh) => readCiRun("owner/repo", 9, gh), asynchronous: (gh) => readCiRunAsync("owner/repo", 9, gh) });
  await assertSameOver(() => REFUSED, { sync: (gh) => readCiRun("owner/repo", 9, gh), asynchronous: (gh) => readCiRunAsync("owner/repo", 9, gh) });
});

const JOB_URL = "https://github.com/owner/repo/actions/runs/5/job/6";

test("A11-395: readCheckLogAsync reads the log of the job an address names, and logs why it could not, as readCheckLog does", async () => {
  const lines: string[] = [];
  const asyncLines: string[] = [];
  const log = await assertSameOver(() => "line one\nline two", { sync: (gh) => readCheckLog(JOB_URL, gh, (line) => { lines.push(line); }), asynchronous: (gh) => readCheckLogAsync(JOB_URL, gh, { log: (line) => { asyncLines.push(line); } }) });
  assert.equal(log.value, "line one\nline two");
  assert.deepEqual([lines, asyncLines], [[], []]);
  lines.length = 0;
  const refused = await assertSameOver(() => REFUSED, { sync: (gh) => readCheckLog(JOB_URL, gh, (line) => { lines.push(line); }), asynchronous: (gh) => readCheckLogAsync(JOB_URL, gh, { log: (line) => { asyncLines.push(line); } }) });
  assert.equal(refused.value, null);
  assert.deepEqual(asyncLines, lines, "the same reason is logged");
  assert.equal(lines.length, 1);
  await assertSameOver(() => "x", { sync: (gh) => readCheckLog("https://github.com/owner/repo/runs/1", gh, () => undefined), asynchronous: (gh) => readCheckLogAsync("https://github.com/owner/repo/runs/1", gh, { log: () => undefined }), atLeast: 0 });
});

const JOB_URLS = [JOB_URL, "https://github.com/owner/repo/actions/runs/5/job/7", "https://github.com/owner/other/actions/runs/8/job/9", "https://github.com/owner/repo/runs/1"];

test("A11-395: rerunFailedChecksAsync reruns each run once, in order, and stops at the first refusal, as rerunFailedChecks does", async () => {
  const rerun = await assertSameOver(() => "", { sync: (gh) => rerunFailedChecks(JOB_URLS, gh), asynchronous: (gh) => rerunFailedChecksAsync(JOB_URLS, gh), atLeast: 2 });
  assert.deepEqual([rerun.value, rerun.calls.filter((call) => call.startsWith("run rerun ")).length], [null, 2], "the two runs the addresses name, and none for the address that names no job");
  const stopped = await assertSameOver((arguments_) => (arguments_[0] === "run" && arguments_[2] === "5" ? REFUSED : ""), { sync: (gh) => rerunFailedChecks(JOB_URLS, gh), asynchronous: (gh) => rerunFailedChecksAsync(JOB_URLS, gh), atLeast: 1 });
  assert.deepEqual([stopped.value, stopped.calls.length], ["Command failed: gh run rerun 5 --failed -R owner/repo", 2], "the first line of the refusal, and the second run is not asked after the first was refused");
});

test("A11-395: rerunRunsAsync reruns each whole run once, in order, and stops at the first refusal, as rerunRuns does", async () => {
  const rerun = await assertSameOver(() => "", { sync: (gh) => rerunRuns(JOB_URLS, gh), asynchronous: (gh) => rerunRunsAsync(JOB_URLS, gh), atLeast: 2 });
  assert.ok(rerun.calls.every((call) => !call.includes("--failed")), "the whole run, not its failed jobs");
  const stopped = await assertSameOver((arguments_) => (arguments_[2] === "5" ? REFUSED : ""), { sync: (gh) => rerunRuns(JOB_URLS, gh), asynchronous: (gh) => rerunRunsAsync(JOB_URLS, gh), atLeast: 1 });
  assert.equal(stopped.calls.length, 1);
  const none = await assertSameOver(() => "", { sync: (gh) => rerunRuns([], gh), asynchronous: (gh) => rerunRunsAsync([], gh), atLeast: 0 });
  assert.equal(none.value, null);
});

test("A11-395: updateBranchAsync answers updated, conflict, up-to-date and refused as updateBranch does", async () => {
  const updated = await assertSameOver(() => "{}", { sync: (gh) => updateBranch(PULL, SHA, gh), asynchronous: (gh) => updateBranchAsync(PULL, SHA, gh) });
  assert.deepEqual(updated.value, { kind: "updated" });
  const conflict = await assertSameOver(() => ({ fail: "gh: merge conflict between base and head (HTTP 422)" }), { sync: (gh) => updateBranch(PULL, SHA, gh), asynchronous: (gh) => updateBranchAsync(PULL, SHA, gh) });
  assert.deepEqual(conflict.value, { kind: "conflict" });
  const current = await assertSameOver(() => ({ fail: "gh: There are no new commits on the base branch. (HTTP 422)" }), { sync: (gh) => updateBranch(PULL, SHA, gh), asynchronous: (gh) => updateBranchAsync(PULL, SHA, gh) });
  assert.deepEqual(current.value, { kind: "up-to-date" });
  const refused = await assertSameOver(() => REFUSED, { sync: (gh) => updateBranch(PULL, SHA, gh), asynchronous: (gh) => updateBranchAsync(PULL, SHA, gh) });
  assert.deepEqual(refused.value, { kind: "refused", reason: "HTTP 403: Resource not accessible by integration" });
  const stray = await assertSameOver(() => "{}", { sync: (gh) => updateBranch("https://example.com/x", SHA, gh), asynchronous: (gh) => updateBranchAsync("https://example.com/x", SHA, gh), atLeast: 0 });
  assert.deepEqual(stray.value, { kind: "refused", reason: "https://example.com/x is not a GitHub pull request address" });
});

test("A11-395: closePullAsync closes first and comments after, leaves a refused comment unsaid and throws a refused close, as closePull does", async () => {
  const closed = await assertSameOver(() => "{}", { sync: (gh) => closePull(PULL, "closed by agent-org", gh), asynchronous: (gh) => closePullAsync(PULL, "closed by agent-org", gh), atLeast: 2 });
  assert.deepEqual(closed.calls.map((call) => /-X (\w+)/.exec(call)?.[1]), ["PATCH", "POST"], "the close comes before the comment");
  const uncommented = await assertSameOver((arguments_) => (arguments_.includes("POST") ? REFUSED : "{}"), { sync: (gh) => closePull(PULL, "c", gh), asynchronous: (gh) => closePullAsync(PULL, "c", gh), atLeast: 2 });
  assert.equal(uncommented.threw, undefined, "a pull request closed without its comment is closed");
  const refused = await assertSameOver(() => REFUSED, { sync: (gh) => closePull(PULL, "c", gh), asynchronous: (gh) => closePullAsync(PULL, "c", gh), atLeast: 1 });
  assert.deepEqual([refused.threw, refused.calls.length], ["HTTP 403: Resource not accessible by integration", 1], "no comment is posted on a pull request that stayed open");
  const stray = await assertSameOver(() => "{}", { sync: (gh) => closePull("https://example.com/x", "c", gh), asynchronous: (gh) => closePullAsync("https://example.com/x", "c", gh), atLeast: 0 });
  assert.match(stray.threw ?? "", /is not a GitHub pull request address/);
});

test("A11-395: commentOnPullAsync posts one comment, and throws GitHub's first line for a refusal and for a stray address, as commentOnPull does", async () => {
  const posted = await assertSameOver(() => "{}", { sync: (gh) => commentOnPull(PULL, "hello", gh), asynchronous: (gh) => commentOnPullAsync(PULL, "hello", gh) });
  assert.equal(posted.threw, undefined);
  const refused = await assertSameOver(() => REFUSED, { sync: (gh) => commentOnPull(PULL, "hello", gh), asynchronous: (gh) => commentOnPullAsync(PULL, "hello", gh) });
  assert.equal(refused.threw, "HTTP 403: Resource not accessible by integration");
  const stray = await assertSameOver(() => "{}", { sync: (gh) => commentOnPull("https://example.com/x", "hello", gh), asynchronous: (gh) => commentOnPullAsync("https://example.com/x", "hello", gh), atLeast: 0 });
  assert.match(stray.threw ?? "", /is not a GitHub pull request address/);
});

/** What a log read that fails with `message` answers, how many lines it logs, and what `onNoAnswer` is told. */
const seen = async (message: string) => {
  const logged: string[] = [];
  const unanswered: string[] = [];
  const read = await readCheckLogAsync(JOB_URL, () => Promise.reject(new Error(message)), { log: (line) => void logged.push(line), onNoAnswer: (why) => void unanswered.push(why) });
  return [read, logged.length, unanswered];
};

test("HEY-448: a log GitHub gave no answer for is told to onNoAnswer and not logged; a refusal is logged", async () => {
  for (const message of ["gh: HTTP 502: Bad gateway", "GitHub is unavailable: 11 calls in a row failed", "gh: API rate limit (HTTP 429)"]) assert.deepEqual(await seen(message), [null, 0, [message]], message);
  for (const message of ["gh: Not Found (HTTP 404)", "gh: HTTP 410: Gone", "gh: Forbidden (HTTP 403)"]) assert.deepEqual(await seen(message), [null, 1, []], message);
});

test("HEY-503: a log the breaker held off is not logged; a 404 or a 502 with no onNoAnswer is", async () => {
  const heldOff = new ServiceUnavailableError({ service: "github", failures: 12, until: 0 });
  const lines: string[] = [];
  const read = (error: Error) => readCheckLogAsync(JOB_URL, () => Promise.reject(error), { log: (line) => void lines.push(line) });
  assert.equal(await read(heldOff), null);
  assert.deepEqual(lines, []);
  for (const message of ["gh: Not Found (HTTP 404)", "gh: HTTP 502: Bad gateway"]) assert.equal(await read(new Error(message)), null);
  assert.deepEqual(lines, ["gh: Not Found (HTTP 404)", "gh: HTTP 502: Bad gateway"].map((why) => `the log of the job at ${JOB_URL} could not be read: ${why}`));
});
