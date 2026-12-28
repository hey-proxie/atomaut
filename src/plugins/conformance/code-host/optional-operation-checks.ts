/** The conformance checks of the optional operations a code host may leave out (contracts 1.4 to 5.11), each run only when the host has its operation. */

import { present } from "../../../lib/present.ts";
import { DEPENDENCY_PULL_AUTHOR } from "../../contracts/code-host.ts";
import type { CodeHost } from "../../contracts/code-host.types.ts";
import type { RepositoryPathEntry } from "../../contracts/code-host-repository-path.types.ts";
import type { Subject } from "../rows-support.types.ts";
import { expect, hasFunctions, isObject, isString } from "../suite.ts";
import type { Conditional } from "../suite.types.ts";
import type { PromiseCall, RepositoryPathAddress } from "./optional-operation-checks.types.ts";
import { withChange, withCheck, withClaim, withRepositories, withWrapper } from "./probe-guards.ts";

/** The statuses a workflow run may be in (contract 1.17), and a run id no host holds. */
const CI_STATUSES: ReadonlySet<unknown> = new Set(["queued", "in_progress", "completed"]);
const MISSING_RUN_ID = 2_000_000_000;
/** A repository no host holds (contract 1.18). */
const MISSING_REPOSITORY = "no-such-owner/no-such-repository";
/** A path no repository holds (contract 4.5). */
const MISSING_PATH = "no-such-path-a11-505/none.md";
/** An address that names no job and no run. */
const NO_JOB = "https://example.invalid/checks/not-a-job";
/** A commit no repository holds (contract 5.11). */
const MISSING_COMMIT = "0".repeat(40);
/** A workflow file no repository holds (contract 4.16). */
const MISSING_WORKFLOW = "no-such-workflow-hey-303.yml";

/**
 * Whether the call REJECTS, or throws before it answers a promise: how an operation of contract 4.0 refuses what it cannot do.
 * @param call the operation to try, which answers a promise
 */
async function rejects(call: PromiseCall): Promise<boolean> {
  try {
    await call();
    return false;
  } catch {
    return true;
  }
}

const isTime = (value: unknown): boolean => value === null || (isString(value) && !Number.isNaN(Date.parse(value)));
const isRunRead = (run: any): boolean => isObject(run) && Number.isSafeInteger(run.id) && isString(run.headSha) && isString(run.createdAt) && CI_STATUSES.has(run.status) && Array.isArray(run.jobs);
const isJobRead = (job: any): boolean => isObject(job) && Array.isArray(job.labels) && job.labels.every(isString) && isTime(job.startedAt) && isTime(job.completedAt);

export const OPTIONAL_OPERATION_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "readCheckLog reads the log behind a failing check": withCheck("no check's log is read", async ({ host, check }) => {
    const log = await host.readCheckLog(check.detailsUrl);
    expect(isString(log) && log.includes(check.log), `readCheckLog(${check.detailsUrl}) must read the log the host holds`);
  }),
  "a claim written on a head is read back from it": withClaim("no claim is written", async ({ host, claim }) => {
    const description = `claimed by conformance at ${new Date(0).toISOString()}, lease 60 min`;
    const before = await host.readReviewClaims(claim.repository, claim.head);
    expect("entries" in before, `readReviewClaims(${claim.repository}, ${claim.head}) must read the head the probe names`);
    expect(await host.writeReviewClaim({ repository: claim.repository, head: claim.head, description, environment: claim.environment }) === null, "writeReviewClaim must answer null once the claim is written");
    const after = await host.readReviewClaims(claim.repository, claim.head);
    expect("entries" in after && after.entries.length === before.entries.length + 1 && after.entries.some((entry) => entry.description === description), "the claim written must be read back among the head's entries");
  }),
  "the verdict door is a file the plugin ships, with the program that installs it": {
    applies: ({ host }) => host.verdictDoor !== undefined,
    reason: "the code host ships no verdict door, which is optional (contract 1.5)",
    run: ({ host }) => {
      const door = present(host.verdictDoor, "the verdict door of the code host");
      expect(isString(door.source) && door.source.startsWith("/") && isString(door.installer) && door.installer.startsWith("/"), "verdictDoor must be { source, installer }, each an absolute path");
    },
  },
  "readMergedFindings reads what a merged pull request found, and answers null for one it cannot read or that has not merged": {
    applies: ({ host }) => typeof host.readMergedFindings === "function",
    reason: "the code host has no readMergedFindings, which is optional (contract 1.4)",
    run: async ({ host, probe }) => {
      expect((await host.readMergedFindings!(probe.missing)) === null, "readMergedFindings must answer null for what it cannot read: null is never 'it found nothing'");
      expect((await host.readMergedFindings!(probe.pull)) === null, "readMergedFindings must answer null for a pull request that has not merged, whose findings are not final");
      if (probe.merged === undefined) return;
      const found = (await host.readMergedFindings!(probe.merged));
      expect(isObject(found) && isString(found.title) && Number.isSafeInteger(found.number) && isString(found.body) && Array.isArray(found.sections), `readMergedFindings(${probe.merged}) must read { title, number, body, sections }`);
      expect(found.sections.every((section) => isString(section.file) && isString(section.heading) && isString(section.text)), "each section must be { file, heading, text }");
    },
  },
  "readMergedDescription reads a merged pull request's title, number and body, and answers null for one it cannot read or that has not merged": {
    applies: ({ host }) => typeof host.readMergedDescription === "function",
    reason: "the code host has no readMergedDescription, which is optional (contract 5.8)",
    run: async ({ host, probe }) => {
      expect((await host.readMergedDescription!(probe.missing)) === null, "readMergedDescription must answer null for what it cannot read");
      expect((await host.readMergedDescription!(probe.pull)) === null, "readMergedDescription must answer null for a pull request that has not merged");
      if (probe.merged === undefined) return;
      const found = (await host.readMergedDescription!(probe.merged));
      expect(isObject(found) && isString(found.title) && Number.isSafeInteger(found.number) && isString(found.body), `readMergedDescription(${probe.merged}) must read { title, number, body }`);
    },
  },
  "readPullMerge answers null for a pull request it cannot read, and how a pull request ended otherwise": {
    applies: ({ host }) => typeof host.readPullMerge === "function",
    reason: "the code host has no readPullMerge, which is optional (contract 4.12)",
    run: async ({ host, probe }) => {
      expect(await host.readPullMerge!(probe.missing) === null, "readPullMerge must answer null for what it cannot read: null is never 'it is open'");
      const open = await host.readPullMerge!(probe.pull);
      expect(isObject(open) && open.state === "open" && open.mergedAt === null && open.mergeCommit === null && open.closedAt === null, `readPullMerge(${probe.pull}) must read an open pull request as { state: "open", mergedAt: null, mergeCommit: null, closedAt: null }`);
      if (probe.merged === undefined) return;
      const merged = await host.readPullMerge!(probe.merged);
      expect(isObject(merged) && merged.state === "merged" && (merged.mergedAt === null || isString(merged.mergedAt)) && (merged.mergeCommit === null || isString(merged.mergeCommit)), `readPullMerge(${probe.merged}) must read a merged pull request as { state: "merged", mergedAt, mergeCommit }, each text or null`);
    },
  },
  "readClosedWork answers null for a pull request it cannot read or that is open, and reads what a closed one still held": {
    applies: ({ host }) => typeof host.readClosedWork === "function",
    reason: "the code host has no readClosedWork, which is optional (contract 1.20)",
    run: async ({ host, probe }) => {
      expect(await host.readClosedWork!(probe.missing) === null, "readClosedWork must answer null for what it cannot read: null is never 'it held nothing'");
      expect(await host.readClosedWork!(probe.pull) === null, "readClosedWork must answer null for a pull request that is open, whose work is not final");
      if (probe.merged !== undefined) expect(await host.readClosedWork!(probe.merged) === null, "readClosedWork must answer null for a pull request that merged, whose work is on its base");
      if (probe.closed === undefined) return;
      const held = await host.readClosedWork!(probe.closed);
      expect(isObject(held) && Number.isSafeInteger(held.number) && held.url === probe.closed && isString(held.base) && isString(held.branch) && isString(held.head) && Array.isArray(held.commits) && Array.isArray(held.files) && typeof held.filesComplete === "boolean",
        `readClosedWork(${probe.closed}) must read { number, url, base, branch, head, commits, files, filesComplete }`);
      expect(held.commits.length > 0 && held.commits.every((commit) => isString(commit.sha) && isString(commit.subject)), "each commit must be { sha, subject }, and the probe's closed pull request holds one");
      expect(held.files.length > 0 && held.files.every(isString), "the files must be paths, and the probe's closed pull request changes one");
    },
  },
  "readDefaultBranchRed answers the checks failing on a default branch's head, and null for a repository it cannot read": {
    applies: ({ host }) => typeof host.readDefaultBranchRed === "function",
    reason: "the code host has no readDefaultBranchRed, which is optional (contract 1.13)",
    run: async ({ host, probe }) => {
      const red = await host.readDefaultBranchRed!(probe.repository);
      expect(red === null || (isObject(red) && isString(red.branch) && isString(red.head) && Array.isArray(red.failing) && red.failing.every(isString) && (red.passing === undefined || (Array.isArray(red.passing) && red.passing.every(isString)))), `readDefaultBranchRed(${probe.repository}) must read { branch, head, failing, passing? } or be null`);
      expect(await host.readDefaultBranchRed!("not a repository") === null, "readDefaultBranchRed must answer null for what it cannot read: null is never 'nothing is red'");
    },
  },
  "readQueueFailure answers null for what it cannot read, and reads the failing job behind a removal": {
    applies: ({ host }) => typeof host.readQueueFailure === "function",
    reason: "the code host has no readQueueFailure, which is optional (contract 1.21)",
    run: async ({ host, probe }) => {
      expect(await host.readQueueFailure!(probe.missing, "0".repeat(40)) === null, "readQueueFailure must answer null for what it cannot read: null is never 'no job failed'");
      expect(await host.readQueueFailure!(probe.pull, "0".repeat(40)) === null, "readQueueFailure must answer null for a merge group it holds no run of");
      if (probe.queueFailure === undefined) return;
      const failure = await host.readQueueFailure!(probe.pull, probe.queueFailure.groupCommit);
      expect(isObject(failure) && Number.isSafeInteger(failure.runId) && isString(failure.runUrl) && Array.isArray(failure.jobs), `readQueueFailure(${probe.pull}) must read { runId, runUrl, jobs }`);
      expect(failure.jobs.every((job) => isString(job.name) && (job.step === null || isString(job.step)) && isString(job.detailsUrl)), "each job must be { name, step, detailsUrl }");
      expect(failure.jobs.some((job) => job.name === present(probe.queueFailure, "the queue failure named by the probe").job), `readQueueFailure(${probe.pull}) must list the failing job ${probe.queueFailure.job}`);
    },
  },
  "holdFromQueue puts the hold on a pull request and takes it off, and throws for one it cannot read": {
    applies: ({ host }) => typeof host.holdFromQueue === "function",
    reason: "the code host has no holdFromQueue, which is optional (contract 1.21)",
    run: async ({ host, probe }) => {
      expect(await host.holdFromQueue!(probe.pull, true) === true, "holdFromQueue(url, true) must answer true once the hold is on");
      expect(await host.holdFromQueue!(probe.pull, false) === true, "holdFromQueue(url, false) must answer true once the hold is off");
      expect(await host.holdFromQueue!(probe.pull, false) === true, "taking off a hold that is not there must be done, not a refusal");
      expect(await rejects(() => host.holdFromQueue!(probe.missing, true)), "holdFromQueue must reject for a pull request it cannot read, never answer as if the hold were on");
    },
  },
  "updateBranch refuses an address that is no pull request, and never throws": {
    applies: ({ host }) => typeof host.updateBranch === "function",
    reason: "the code host has no updateBranch, which is optional (contract 1.15)",
    run: async ({ host }) => {
      const answer = await host.updateBranch!("not a pull request", "0".repeat(40));
      expect(isObject(answer) && answer.kind === "refused" && isString(answer.reason) && answer.reason !== "", "updateBranch must answer { kind: \"refused\", reason } for what is no pull request of the host, not reject or say it updated");
    },
  },
  "closePull throws for an address that is no pull request, so no caller reads a refusal as a close": {
    applies: ({ host }) => typeof host.closePull === "function",
    reason: "the code host has no closePull, which is optional (contract 1.22)",
    run: async ({ host }) => {
      expect(await rejects(() => host.closePull!("not a pull request", "closed by the conformance suite")), "closePull must reject for what is no pull request of the host, not answer as if it had closed it");
    },
  },
  "commentOnPull throws for an address that is no pull request, so no caller reads a refusal as a post": {
    applies: ({ host }) => typeof host.commentOnPull === "function",
    reason: "the code host has no commentOnPull, which is optional (contract 1.26)",
    run: async ({ host }) => {
      expect(await rejects(() => host.commentOnPull!("not a pull request", "posted by the conformance suite")), "commentOnPull must reject for what is no pull request of the host, not answer as if it had posted");
    },
  },
  "stackMergeFactsOf answers null for a pull request it cannot read, and says a pull request in no stack is not stacked": {
    applies: ({ host }) => typeof host.stackMergeFactsOf === "function",
    reason: "the code host has no stackMergeFactsOf, which is optional (contract 1.16)",
    run: async ({ host, probe }) => {
      expect(await host.stackMergeFactsOf!(probe.missing) === null, "stackMergeFactsOf must answer null for a pull request it cannot read: null is never 'it is not in a stack'");
      const facts = await host.stackMergeFactsOf!(probe.pull);
      expect(isObject(facts) && facts.stacked === false && isString(facts.base) && isString(facts.defaultBranch) && isString(facts.head) && facts.settled === null && facts.refusal === null,
        `stackMergeFactsOf(${probe.pull}) must read { stacked: false, base, defaultBranch, head, settled: null, refusal: null } for an open pull request in no stack`);
    },
  },
  "stackMergeFactsOf reads the refusal of the stack merge that the arm bot left on a stacked pull request": {
    applies: ({ host, probe }) => typeof host.stackMergeFactsOf === "function" && probe.stackRefusal !== undefined,
    reason: "the code host has no stackMergeFactsOf (optional, contract 1.16) or the probe names no stacked pull request with a refusal",
    run: async ({ host, probe }) => {
      const { pull, head, reason } = present(probe.stackRefusal, "the stack refusal named by the probe");
      const facts = await host.stackMergeFactsOf!(pull);
      expect(isObject(facts) && facts.stacked === true && facts.settled === null, `stackMergeFactsOf(${pull}) must read an open pull request in a stack as stacked and not settled`);
      expect(isObject(facts.refusal) && facts.refusal.head === head && isString(facts.refusal.reason) && facts.refusal.reason.includes(reason), `stackMergeFactsOf(${pull}) must read the refusal at ${head} with GitHub's reason`);
    },
  },
  "requestStackMerge throws when the request is refused, so no caller reads it as made": {
    applies: ({ host, probe }) => typeof host.requestStackMerge === "function" && probe.stackRequestRefused !== undefined,
    reason: "the code host has no requestStackMerge (optional, contract 1.16) or the probe names no request it refuses",
    run: async ({ host, probe }) => expect(await rejects(() => host.requestStackMerge!(present(probe.stackRequestRefused, "the refused stack request named by the probe"))), "requestStackMerge must reject for a request the host refuses: a hand-back that was not made is never done"),
  },
  "readEqualPatchApproval answers an approval, \"none\" or null, and null for a pull request it cannot read": {
    applies: ({ host }) => typeof host.readEqualPatchApproval === "function",
    reason: "the code host has no readEqualPatchApproval, which is optional (contract 4.3)",
    run: async ({ host, probe }) => {
      expect(await host.readEqualPatchApproval!(probe.missing, "0000000", "a11ign-reviewer") === null, `readEqualPatchApproval(${probe.missing}) must answer null for a pull request it cannot read: null is never "none"`);
      const answer = await host.readEqualPatchApproval!(probe.pull, "0000000", "a11ign-reviewer");
      const isApproval = isObject(answer) && isString(answer.commit) && isString(answer.review) && typeof answer.at === "number";
      expect(answer === null || answer === "none" || isApproval, `readEqualPatchApproval(${probe.pull}) must answer { commit, review, at }, "none" or null`);
    },
  },
  "readPullRecord answers null for a pull request it cannot read, and a record with every field for one it holds": {
    applies: ({ host }) => typeof host.readPullRecord === "function",
    reason: "the code host has no readPullRecord, which is optional (contract 4.4)",
    run: async ({ host, probe }) => {
      expect(await host.readPullRecord!(probe.missing) === null, `readPullRecord(${probe.missing}) must answer null for a pull request it cannot read: null is never "it has none of these"`);
      const record = await host.readPullRecord!(probe.pull);
      expect(isObject(record) && record.url === probe.pull && record.repository === probe.repository && Number.isSafeInteger(record.number) && [record.title, record.body, record.author, record.base, record.branch, record.head].every(isString)
        && ["open", "merged", "closed"].includes(record.state) && typeof record.draft === "boolean", `readPullRecord(${probe.pull}) must read { url, repository, number, title, body, author, state, draft, base, branch, head }`);
      const { merge } = record;
      expect(isObject(merge) && ["mergeable", "conflicting", "unknown"].includes(merge.mergeable) && (merge.mergeState === null || isString(merge.mergeState)) && typeof merge.armed === "boolean" && typeof merge.queued === "boolean",
        "a record's merge must be { mergeable, mergeState, reviewDecision, armed, queued }");
      expect([record.reviews, record.inlineComments, record.checks, record.overlapping].every(Array.isArray) && record.files.every(isString) && typeof record.filesComplete === "boolean" && typeof record.overlapComplete === "boolean",
        "a record's reviews, inline comments, checks, files and overlapping pull requests must be lists, with filesComplete and overlapComplete");
      expect(record.overlapping.every((other) => isString(other.url) && other.url !== probe.pull && other.sharedFiles.length > 0), "an overlapping pull request is another one, and shares at least one file");
    },
  },
  "readPullRecord's labels, when given, are the names of the pull request's labels": {
    applies: ({ host }) => typeof host.readPullRecord === "function",
    reason: "the code host has no readPullRecord, which is optional (contract 4.4)",
    run: async ({ host, probe }) => {
      const record = await host.readPullRecord!(probe.pull);
      const labels = record?.labels;
      expect(labels === undefined || (Array.isArray(labels) && labels.every(isString)), "a record's labels, when given (contract 4.6), must be a list of names");
    },
  },
  "readRepoPath answers missing for a path the host has none of, a file's text, and a directory's entries": {
    applies: ({ host }) => typeof host.readRepoPath === "function",
    reason: "the code host has no readRepoPath, which is optional (contract 4.5)",
    run: async ({ host, probe }) => {
      await expectRepositoryMissing(host, probe.repository);
      if (probe.repoFile !== undefined) await expectRepositoryFile(host, probe.repoFile);
      if (probe.repoDirectory !== undefined) await expectRepositoryDirectory(host, probe.repoDirectory);
    },
  },
  "readApprovedUnqueued answers each repository on its own, and says one it cannot read, never an empty list": {
    applies: ({ host }) => typeof host.readApprovedUnqueued === "function",
    reason: "the code host has no readApprovedUnqueued, which is optional (contract 5.6)",
    run: async ({ host, probe }) => {
      const answered = await host.readApprovedUnqueued!([probe.repository, "not a repository"]);
      if (answered === null) return;
      expect(answered.map(({ repository }) => repository).join(",") === `${probe.repository},not a repository`, "readApprovedUnqueued must answer each repository asked, in order");
      expect(answered[1].pulls === null, "readApprovedUnqueued must answer pulls: null for a repository it cannot read: never an empty list");
      expect(answered[0].pulls === null || answered[0].pulls.every((pull) => isString(pull.url) && Number.isSafeInteger(pull.number) && isString(pull.title) && isString(pull.author) && typeof pull.draft === "boolean" && Array.isArray(pull.holds)),
        `readApprovedUnqueued(${probe.repository}) must read { url, repository, number, title, author, draft, holds, removal }`);
    },
  },
  "readMergedPulls answers each repository on its own, and says one it cannot read, never an empty list": {
    applies: ({ host }) => typeof host.readMergedPulls === "function",
    reason: "the code host has no readMergedPulls, which is optional (contract 5.9)",
    run: async ({ host, probe }) => {
      const answered = await host.readMergedPulls!([probe.repository, "not a repository"], { since: "2026-01-01T00:00:00Z", until: "2026-01-02T00:00:00Z" });
      expect(answered.map(({ repository }) => repository).join(",") === `${probe.repository},not a repository`, "readMergedPulls must answer each repository asked, in order");
      expect(answered[1].pulls === null, "readMergedPulls must answer pulls: null for a repository it cannot read: never an empty list");
      expect(answered[0].pulls === null || answered[0].pulls.every((pull) => isString(pull.url) && Number.isSafeInteger(pull.number) && isString(pull.openedAt) && isString(pull.mergedAt) && Array.isArray(pull.removals)),
        `readMergedPulls(${probe.repository}) must read { url, repository, number, openedAt, mergedAt, firstReviewAt, approvedAt, removals }`);
    },
  },
  "readQueuedHead answers null for a pull request and a merge group it cannot read": {
    applies: ({ host }) => typeof host.readQueuedHead === "function",
    reason: "the code host has no readQueuedHead, which is optional (contract 5.6)",
    run: async ({ host, probe }) => {
      expect(await host.readQueuedHead!(probe.missing, "0".repeat(40)) === null, "readQueuedHead must answer null for what it cannot read");
      expect(await host.readQueuedHead!(probe.pull, "0".repeat(40)) === null, "readQueuedHead must answer null for a merge group it does not hold");
    },
  },
  "readOpenWork answers null for what it cannot read and for a pull request that is not open, and reads what an open one holds": {
    applies: ({ host }) => typeof host.readOpenWork === "function",
    reason: "the code host has no readOpenWork, which is optional (contract 4.4)",
    run: async ({ host, probe }) => {
      expect(await host.readOpenWork!(probe.missing) === null, "readOpenWork must answer null for what it cannot read: null is never 'it holds nothing'");
      if (probe.closed !== undefined) expect(await host.readOpenWork!(probe.closed) === null, "readOpenWork must answer null for a pull request that is closed: what it held is readClosedWork's");
      if (probe.merged !== undefined) expect(await host.readOpenWork!(probe.merged) === null, "readOpenWork must answer null for a pull request that merged, whose work is on its base");
      const held = await host.readOpenWork!(probe.pull);
      expect(isObject(held) && held.url === probe.pull && Number.isSafeInteger(held.number) && isString(held.base) && isString(held.branch) && isString(held.head) && Array.isArray(held.commits) && Array.isArray(held.files) && typeof held.filesComplete === "boolean",
        `readOpenWork(${probe.pull}) must read { number, url, base, branch, head, commits, files, filesComplete }`);
      expect(held.commits.every((commit) => isString(commit.sha) && isString(commit.subject)) && held.files.every(isString), "each commit must be { sha, subject }, and each file a path");
    },
  },
  "readCiRun answers null for a run it cannot read": {
    applies: ({ host }) => typeof host.readCiRun === "function",
    reason: "the code host has no readCiRun, which is optional (contract 1.17)",
    run: async ({ host, probe }) => expect(await host.readCiRun!(probe.repository, MISSING_RUN_ID) === null, "readCiRun must answer null for a run it cannot read: null is never 'it has not finished'"),
  },
  "readCiRun reads a workflow run's status, conclusion, address, name and jobs": {
    applies: ({ host, probe }) => typeof host.readCiRun === "function" && probe.ciRun !== undefined,
    reason: "the code host has no readCiRun (optional, contract 1.17) or the probe names no workflow run",
    run: async ({ host, probe }) => {
      const { repository, runId } = present(probe.ciRun, "the workflow run named by the probe");
      const run = await host.readCiRun!(repository, runId);
      expect(isObject(run) && CI_STATUSES.has(run.status) && isString(run.url) && isString(run.name), `readCiRun(${repository}, ${runId}) must read { status: queued | in_progress | completed, conclusion, url, name, jobs }`);
      const hasConclusion = isString(run.conclusion) && run.conclusion !== "";
      const isCompleted = run.status === "completed";
      expect(isCompleted === hasConclusion, "a run has a conclusion once it has completed, and has none before");
      expect(run.jobs === null || (isObject(run.jobs) && Number.isSafeInteger(run.jobs.done) && Number.isSafeInteger(run.jobs.total) && run.jobs.done >= 0 && run.jobs.done <= run.jobs.total && run.jobs.total >= 1), "jobs must be null (none listed) or { done, total } with done no more than total, and at least one job");
    },
  },
  "readRunArtifacts answers null for a run it cannot read": {
    applies: ({ host }) => typeof host.readRunArtifacts === "function",
    reason: "the code host has no readRunArtifacts, which is optional (contract 4.14)",
    run: async ({ host, probe }) => expect(await host.readRunArtifacts!(probe.repository, MISSING_RUN_ID, "build") === null, "readRunArtifacts must answer null for a run it cannot read: null is never 'it has no such artifact'"),
  },
  "readWorkflowStanding answers null for a repository it cannot read, and none for a workflow it has none of": {
    applies: ({ host }) => typeof host.readWorkflowStanding === "function",
    reason: "the code host has no readWorkflowStanding, which is optional (contract 4.16)",
    run: async ({ host, probe }) => {
      expect(await host.readWorkflowStanding!(MISSING_REPOSITORY, "release.yml") === null, "readWorkflowStanding must answer null for a repository it cannot read: null is never 'it has no such workflow'");
      const standing = await host.readWorkflowStanding!(probe.repository, MISSING_WORKFLOW);
      expect(standing?.kind === "none", "readWorkflowStanding must answer { kind: \"none\" } for a workflow the repository has none of");
    },
  },
  "readReleasesHolding answers null for a repository it cannot read, and says only of the commits asked what it holds": {
    applies: ({ host }) => typeof host.readReleasesHolding === "function",
    reason: "the code host has no readReleasesHolding, which is optional (contract 5.11)",
    run: async ({ host, probe }) => {
      expect(await host.readReleasesHolding!(MISSING_REPOSITORY, [MISSING_COMMIT]) === null, "readReleasesHolding must answer null for a repository it cannot read: null is never 'it has no releases'");
      const answer = await host.readReleasesHolding!(probe.repository, [MISSING_COMMIT]);
      expect(isObject(answer) && typeof answer.publishes === "boolean" && Array.isArray(answer.held) && Array.isArray(answer.unread), `readReleasesHolding(${probe.repository}) must read { publishes, held, unread }`);
      expect(answer.held.length === 0 && answer.unread.every((commit) => commit === MISSING_COMMIT), "a commit no release has must not be held, and only a commit asked about may be unread");
    },
  },
  "readUsualDurations answers null for an address that names no job": {
    applies: ({ host }) => typeof host.readUsualDurations === "function",
    reason: "the code host has no readUsualDurations, which is optional (contract 4.17)",
    run: async ({ host }) => expect(await host.readUsualDurations!(NO_JOB) === null, "readUsualDurations must answer null for an address that names no job: null is never 'it never ran'"),
  },
  "readCheckProgress answers null for an address that names no job": {
    applies: ({ host }) => typeof host.readCheckProgress === "function",
    reason: "the code host has no readCheckProgress, which is optional (contract 5.15)",
    run: async ({ host }) => expect(await host.readCheckProgress!(NO_JOB) === null, "readCheckProgress must answer null for an address that names no job: null is never 'no step has finished'"),
  },
  "cancelRuns of no runs cancels nothing and says so": {
    applies: ({ host }) => typeof host.cancelRuns === "function",
    reason: "the code host has no cancelRuns, which is optional (contract 4.17)",
    run: async ({ host }) => expect(await host.cancelRuns!([]) === null && await host.cancelRuns!([NO_JOB]) === null, "cancelRuns must answer null for no addresses, and leave out an address that names no run"),
  },
  "listenToPull answers the function that stops it, and tells nothing once stopped": {
    applies: ({ host }) => typeof host.listenToPull === "function",
    reason: "the code host has no listenToPull, which is optional (contract 4.18)",
    run: ({ host, probe }) => {
      let told = 0;
      const tell = (): void => { told += 1; };
      const stop = host.listenToPull!(probe.pull, { attached: tell, changed: tell, failed: tell });
      expect(typeof stop === "function", "listenToPull must return the function that stops it");
      stop();
      expect(told === 0, "a listener must not be told of anything that never happened");
    },
  },
  "readBranchCi answers null for a repository it cannot read": {
    applies: ({ host }) => typeof host.readBranchCi === "function",
    reason: "the code host has no readBranchCi, which is optional (contract 1.22)",
    run: async ({ host }) => expect((await host.readBranchCi!(MISSING_REPOSITORY, "main", new Map())) === null, "readBranchCi must answer null for a repository it cannot read: null is never 'the branch ran nothing'"),
  },
  "readBranchCi reads a branch's workflow runs with each job's runner labels and times": {
    applies: ({ host, probe }) => typeof host.readBranchCi === "function" && probe.branchCi !== undefined,
    reason: "the code host has no readBranchCi (optional, contract 1.22) or the probe names no branch with runs",
    run: async ({ host, probe }) => {
      const { repository, branch } = present(probe.branchCi, "the branch with CI runs named by the probe");
      const runs = (await host.readBranchCi!(repository, branch, new Map()));
      expect(Array.isArray(runs) && runs.length > 0, `readBranchCi(${repository}, ${branch}) must read the runs on the branch`);
      expect(runs.every(isRunRead), "every run must read { id, headSha, createdAt, status: queued | in_progress | completed, jobs }");
      expect(runs.every((run) => run.jobs.every(isJobRead)), "every job must read { labels: strings, startedAt, completedAt }, each time an ISO time or null");
      expect(runs.some((run) => run.jobs.length > 0), "an unsettled run lists its jobs");
      expect(runs.every((run) => run.attempt === undefined || (Number.isSafeInteger(run.attempt) && run.attempt >= 1)), "a run's attempt, where it is reported, is a positive integer");
      const settled = await host.readBranchCi!(repository, branch, new Map(runs.map((run) => [run.id, run.attempt ?? 1])));
      expect(Array.isArray(settled) && settled.length === runs.length && settled.every((run) => run.jobs.length === 0), "a run the caller holds as settled comes back with no jobs: the host reads each completed run's jobs once");
    },
  },
  "readBranchCi reads again a run whose listed attempt is newer than the one the caller holds": {
    applies: ({ host, probe }) => typeof host.readBranchCi === "function" && probe.branchCi !== undefined,
    reason: "the code host has no readBranchCi (optional, contract 1.22) or the probe names no branch with runs; a host of 4.12 or before reports no attempt, and the check then holds of nothing",
    run: async ({ host, probe }) => {
      const { repository, branch } = present(probe.branchCi, "the branch with CI runs named by the probe");
      const runs = present(await host.readBranchCi!(repository, branch, new Map()), "the CI runs of the branch read from the host");
      if (runs.every((run) => run.attempt === undefined)) return;
      const behind = await host.readBranchCi!(repository, branch, new Map(runs.map((run) => [run.id, (run.attempt ?? 1) - 1])));
      expect(Array.isArray(behind) && behind.length === runs.length && behind.every((run, at) => run.status !== "completed" || run.jobs.length === runs[at].jobs.length), "a run listed at an attempt newer than the one the caller holds comes back with its jobs again: a re-run keeps the run's id");
    },
  },
  "pullsNaming answers null for a repository it cannot read": {
    applies: ({ host }) => typeof host.pullsNaming === "function",
    reason: "the code host has no pullsNaming, which is optional (contract 1.18)",
    run: async ({ host, probe }) => expect(await host.pullsNaming!("ZZZ-1", [probe.repository, MISSING_REPOSITORY]) === null, "pullsNaming must answer null when any repository cannot be read: null is never 'none names it'"),
  },
  "pullsNaming lists the pull requests that name a key, with their state": {
    applies: ({ host, probe }) => typeof host.pullsNaming === "function" && probe.named !== undefined,
    reason: "the code host has no pullsNaming (optional, contract 1.18) or the probe names no pull request that names a key",
    run: async ({ host, probe }) => {
      const { key, repository, url, state } = present(probe.named, "the pull request naming the key");
      const found = await host.pullsNaming!(key, [repository]);
      expect(Array.isArray(found), `pullsNaming(${key}, [${repository}]) must read a list`);
      const pull = found.find((candidate) => candidate.url === url);
      expect(isObject(pull) && pull.repo === repository && pull.state === state && isString(pull.body), `pullsNaming(${key}, [${repository}]) must list ${url} as { url, repo: ${repository}, state: ${state}, body }`);
      expect(found.every((candidate) => ["open", "merged", "closed"].includes(candidate.state) && candidate.repo === repository), "every pull request listed is of a repository asked about, in a state of open, merged or closed");
    },
  },
  "openDependencyPulls answers null for a repository it cannot read": {
    applies: ({ host }) => typeof host.openDependencyPulls === "function",
    reason: "the code host has no openDependencyPulls, which is optional (contract 1.19)",
    run: async ({ host }) => expect((await host.openDependencyPulls!(MISSING_REPOSITORY)) === null, "openDependencyPulls must answer null for a repository it cannot read: null is never 'the bot opened none'"),
  },
  "openDependencyPulls lists the pull requests the dependency bot opened, and no one else's": {
    applies: ({ host, probe }) => typeof host.openDependencyPulls === "function" && probe.dependency !== undefined,
    reason: "the code host has no openDependencyPulls (optional, contract 1.19) or the probe names no pull request the dependency bot opened",
    run: async ({ host, probe }) => {
      const { repository, url, foreign } = present(probe.dependency, "the dependency bot pull request named by the probe");
      const found = (await host.openDependencyPulls!(repository));
      expect(Array.isArray(found), `openDependencyPulls(${repository}) must read a list`);
      const pull = found.find((candidate) => candidate.url === url);
      expect(isObject(pull) && isString(pull.title) && isString(pull.headRefName) && isString(pull.headSha) && pull.headSha !== "" && isString(pull.body) && Number.isSafeInteger(pull.number) && pull.author === DEPENDENCY_PULL_AUTHOR,
        `openDependencyPulls(${repository}) must list ${url} as { url, number, title, headRefName, headSha, author: ${DEPENDENCY_PULL_AUTHOR}, body }`);
      expect(found.every((candidate) => candidate.author === DEPENDENCY_PULL_AUTHOR && candidate.url !== foreign), `openDependencyPulls(${repository}) must list no pull request the bot did not open, ${foreign} among them`);
    },
  },
  "readOwners lists the account first, and readRepositories answers null for an owner it cannot ask about": withRepositories("the repositories a person can pick are not asked", ({ repositories }) => {
    expect(hasFunctions(repositories, ["readOwners", "readRepositories", "repositoryOfRemote", "cloneCommand", "cloneRepository"]), "the repositories group has readOwners, readRepositories, repositoryOfRemote, cloneCommand and cloneRepository functions");
    const owners = repositories.readOwners();
    expect(owners === null || (Array.isArray(owners) && owners.length > 0 && owners[0].kind === "account" && owners.slice(1).every((owner) => owner.kind === "organisation") && owners.every((owner) => isString(owner.login) && owner.login !== "")),
      "readOwners() must be null (could not ask), or the signed-in account first and then the organisations, each with a login");
    expect(repositories.readRepositories({ login: "no-such-owner-on-this-host", kind: "organisation" }) === null, "readRepositories must answer null for an owner it cannot ask about: null is never 'it has no repositories'");
    const listed = repositories.listRepositories?.({ login: "no-such-owner-on-this-host", kind: "organisation" });
    expect(listed === undefined || (isObject(listed) && !Array.isArray(listed) && ("unreadable" in listed ? isString(listed.unreadable) && listed.unreadable !== "" : "rateLimitedUntil" in listed && isString(listed.rateLimitedUntil))),
      "listRepositories, where there is one, must answer { unreadable } or { rateLimitedUntil } for an owner it cannot ask about");
  }),
  "repositoryOfRemote names the repository of its own remote URLs, and of no other host's": withRepositories("the repositories a person can pick are not asked", ({ repositories, probe }) => {
    const urls = probe.remote?.urls ?? [];
    for (const url of urls) expect(JSON.stringify(repositories.repositoryOfRemote(url)) === JSON.stringify(present(probe.remote, "the remote named by the probe").repository), `repositoryOfRemote(${url}) must name ${present(probe.remote, "the remote named by the probe").repository.fullName}`);
    expect(repositories.repositoryOfRemote("https://example.com/owner/name") === null, "repositoryOfRemote must answer null for another host's URL");
    expect(repositories.repositoryOfRemote("") === null, "repositoryOfRemote must answer null for what is no remote");
    expect(isString(repositories.cloneCommand("owner/name", "/work/name")) && repositories.cloneCommand("owner/name", "/work/name").includes("owner/name") && repositories.cloneCommand("owner/name", "/work/name").includes("/work/name"), "cloneCommand must name the repository and the path");
  }),
  "readChange reads a change, and answers null for one it cannot": withChange("the port's reads are not asked", ({ host, change }) => {
    const facts = host.readChange(change);
    expect(isObject(facts) && isString(facts.head) && Array.isArray(facts.checks) && Array.isArray(facts.reviews) && isObject(facts.merge), "readChange must read { ref, head, checks, reviews, merge }");
    expect(host.readChange({ host: change.host, id: "no-such-change" }) === null, "readChange must answer null for a change it cannot read");
  }),
  "armMerge arms the merge and says it is armed": withChange("the merge is not armed", ({ host, change }) => {
    expect(host.armMerge(change) === true, "armMerge must answer true once the merge is armed");
  }),
  "the wrapper is an owned file its own text agrees with": withWrapper("the wrapper is not asked", ({ host, inputs }) => {
    const wrapper = present(host.wrapper, "the wrapper of the code host");
    expect(hasFunctions(wrapper, ["file", "appRoles", "refusal", "divergence", "identityStale", "mintFailure"]), "a wrapper has file, appRoles, refusal, divergence, identityStale and mintFailure functions");
    const { target, mode, expected } = wrapper.file(inputs);
    expect(isString(target) && target !== "" && Number.isSafeInteger(mode) && (expected === null || (isString(expected) && expected !== "")), "wrapper.file() must be { target, mode, expected }: expected is the text, or null when it cannot be read, never ''");
    expect(wrapper.divergence(inputs, { target, installed: expected }) === null, "the wrapper is not diverged from its own text");
    expect(isString(wrapper.divergence(inputs, { target, installed: null })), "wrapper.divergence() must say there is no wrapper where nothing is installed");
    expect(Array.isArray(wrapper.appRoles(inputs)) && wrapper.appRoles(inputs).every(isString), "wrapper.appRoles() must be a list of roles");
  }),
  "the wrapper keeps its own text, and writes it": withWrapper("the wrapper is not asked", ({ host, inputs }) => {
    const wrapper = present(host.wrapper, "the wrapper of the code host");
    const { target, expected } = wrapper.file(inputs);
    expect(expected !== null, "the probe's wrapper must have a text to write");
    expect(wrapper.identityStale(inputs, expected) === false, "the wrapper's own text is not stale");
    expect(wrapper.refusal({ inputs, target, text: expected, installed: expected, allowNoApps: false, under: false, realBin: "/nonexistent/real-bin" }) === null, "the wrapper must not refuse to write its own text over itself");
  }),
  "the wrapper answers whether each declared role mints": withWrapper("the wrapper is not asked", ({ host, inputs }) => {
    const wrapper = present(host.wrapper, "the wrapper of the code host");
    for (const role of wrapper.appRoles(inputs)) {
      const failure = wrapper.mintFailure(inputs, role);
      expect(failure === null || (isString(failure) && failure !== ""), `wrapper.mintFailure(${role}) must be the reason it cannot mint, or null`);
    }
    expect(wrapper.mintFailure(inputs, "no-such-role") === null, "a role with no App has nothing to fail to mint");
  }),
};

/** That `host` answers `missing`, never null, for a path `repository` has none of (contract 4.5): null is "could not ask". */
async function expectRepositoryMissing(host: CodeHost, repository: string): Promise<void> {
  const missing = await host.readRepoPath!(repository, MISSING_PATH);
  expect(missing?.kind === "missing" && missing.repository === repository && missing.path === MISSING_PATH && missing.ref === null,
    `readRepoPath(${repository}, ${MISSING_PATH}) must answer { kind: "missing", repository, path, ref: null } for a path the host has none of: null is "could not ask"`);
}

/** That `host` reads the text file `at` names at the default branch, with its blob and size (contract 4.5). */
async function expectRepositoryFile(host: CodeHost, at: RepositoryPathAddress): Promise<void> {
  const file = await host.readRepoPath!(at.repository, at.path);
  const isFile = file?.kind === "file" && isString(file.text) && isString(file.sha) && Number.isSafeInteger(file.size);
  expect(isFile && file.path === at.path && file.ref === null, `readRepoPath(${at.repository}, ${at.path}) must read { kind: "file", repository, path, ref: null, sha, size, text }`);
}

/** That `host` lists the directory `at` names at the default branch, with at least one entry, its directories first (contract 4.5). */
async function expectRepositoryDirectory(host: CodeHost, at: RepositoryPathAddress): Promise<void> {
  const listing = await host.readRepoPath!(at.repository, at.path);
  const entries = listing?.kind === "directory" ? listing.entries : [];
  expect(entries.length > 0 && entries.every(isRepositoryEntry), `readRepoPath(${at.repository}, ${JSON.stringify(at.path)}) must read { kind: "directory", entries: [{ name, path, type, size }] }, with at least one entry`);
  const firstOther = entries.findIndex((entry) => entry.type !== "dir");
  expect(firstOther === -1 || entries.slice(firstOther).every((entry) => entry.type !== "dir"), "a directory's entries list its directories first");
}

/** Whether `entry` is a directory entry as contract 4.5 shapes it. PURE. */
function isRepositoryEntry(entry: RepositoryPathEntry): boolean {
  return isString(entry.name) && isString(entry.path) && ["file", "dir", "symlink", "submodule"].includes(entry.type) && Number.isSafeInteger(entry.size);
}
