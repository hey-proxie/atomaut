/** The reads the GitHub code host answers, every one through the asynchronous runner. They answer `null` for "could not ask", never for "there is none". */
import type { CodeHost } from "../../../src/plugins/contracts/code-host.types.ts";
import { conditionalReads } from "../calls/conditional-reads.ts";
import { readCheckLogAsync } from "../checks/check-runs.ts";
import { readDefaultBranchRedAsync } from "../checks/default-branch-checks.ts";
import { guardedExecAsync } from "../checks/doctor-gh.ts";
import { readClosedWorkAsync, readOpenWorkAsync } from "../closed-work.ts";
import { asyncGhRunner } from "../gh.ts";
import type { AsyncGh } from "../index.types.ts";
import { gitPatchId, PATCH_ID_TIMEOUT_MS, readEqualPatchApproval } from "../merge-flow/equal-patch-approval.ts";
import { readMergeFlowAsync } from "../merge-flow/merge-flow.ts";
import { readQueueFailureAsync } from "../merge-flow/merge-queue/queue-failure.ts";
import { readQueuedHead } from "../merge-flow/merge-queue/queued-head.ts";
import { openDependencyPulls } from "../pulls/dependency-pulls.ts";
import { mergedPullReads } from "../pulls/merged-findings.ts";
import { readMergedPulls } from "../pulls/merged-pulls/merged-pulls.ts";
import { openPullUrlsOf } from "../pulls/open-pulls.ts";
import { readPullFeedback } from "../pulls/pull-feedback.ts";
import { readOwnLoginAsync } from "../pulls/pull-feedback/own-login.ts";
import { readPullMerge } from "../pulls/pull-merge.ts";
import { readPullRecord } from "../pulls/pull-record.ts";
import { pullsNamingAsync } from "../pulls/ticket-pulls.ts";
import { readApprovedUnqueued } from "../pulls/unqueued/unqueued.ts";
import { readArchiveState } from "../repository/archive-state.ts";
import { pushAccessOf } from "../repository/push-access.ts";
import { readRepositoryPathAsync } from "../repository/repository-file.ts";
import { currentRepositoryName, readRepositoryName } from "../repository/repository-name.ts";
import { readReplies } from "../reviews/replies.ts";
import { stackMergeFactsOfAsync } from "../stack/stack-merge.ts";
import { createStackSettleReader } from "../stack/stack-settles.ts";
import { createArtifactFilesReader, readArtifactFile } from "../workflow-runs/artifacts.ts";
import { readCheckProgress } from "../workflow-runs/check-progress.ts";
import { readCiRunAsync, readRunArtifactsAsync } from "../workflow-runs/ci-run.ts";
import { readBranchCi } from "../workflow-runs/ci-spend.ts";
import { readJobLine } from "../workflow-runs/job-line.ts";
import { createReleaseCommitsReader } from "../workflow-runs/release-commits.ts";
import { runsInProgressAsync } from "../workflow-runs/rerun-runs.ts";
import { readUsualDurations } from "../workflow-runs/usual-durations.ts";
import { recentWorkflowRuns } from "../workflow-runs/workflow-runs.ts";
import { readWorkflowStanding } from "../workflow-runs/workflow-standing.ts";
import type { HostSeams } from "./code-host-seams.ts";

/**
 * The reads of one pull request the board's sweeps make, and of the account they are made as.
 * @param seams what the operations are made over
 * @param seams.deps the plugin's dependencies, counting their calls
 * @param seams.ghAsync the runner that does not hold the process still
 * @param seams.snapshots what was read of each repository's pull requests
 * @param seams.reviews the reads of a pull request's review state
 */
export function pullReadsOf({ deps, ghAsync, snapshots, reviews }: HostSeams) {
  return {
    readOwnLogin: ownLoginReadOf(ghAsync),
    readPullFeedback: (url, self, options) => readPullFeedback(url, self, { ...options, snapshots, policy: deps.policy }),
    readReplies: (url, request) => readReplies(url, request, snapshots),
    readReviewState: (url, options) => reviews.state(url, deps.policy, options),
    peekReviewState: (url) => reviews.peek(url),
    readPullState: (url) => reviews.pullState(url),
    readPullMerge: (url) => readPullMerge(url, ghAsync),
    readPullRecord: (url) => readPullRecord(url, snapshots, deps.policy),
  } satisfies Partial<CodeHost>;
}

/**
 * The reads of a merged pull request: its description, and what it found.
 * @param seams what the operations are made over
 * @param seams.restAsync the runner its REST reads are made through, conditional on what was read before
 * @param seams.snapshots what was read of each repository's pull requests
 */
export function mergedReadsOf({ restAsync, snapshots }: HostSeams) {
  const { readMergedDescription, readMergedFindings } = mergedPullReads(snapshots, restAsync);
  return {
    readMergedDescription,
    readMergedFindings,
  } satisfies Partial<CodeHost>;
}

/**
 * The reads of the work a pull request holds, and of which pull requests there are.
 * @param seams what the operations are made over
 * @param seams.deps the plugin's dependencies, counting their calls
 * @param seams.ghAsync the runner that does not hold the process still
 * @param seams.snapshots what was read of each repository's pull requests
 */
export function workReadsOf({ deps, ghAsync, snapshots }: HostSeams) {
  return {
    readClosedWork: (url) => readClosedWorkAsync(url, ghAsync),
    readOpenWork: (url) => readOpenWorkAsync(url, ghAsync),
    openPullUrlsOf: (repository) => openPullUrlsOf(repository, snapshots),
    readApprovedUnqueued: (repositories) => readApprovedUnqueued(repositories, ghAsync),
    readMergedPulls: (repositories, window) => readMergedPulls(repositories, window, ghAsync),
    pullsNaming: (key, repositories) => pullsNamingAsync(key, repositories, ghAsync),
    openDependencyPulls: (repository) => openDependencyPulls(repository, snapshots),
    readEqualPatchApproval: (url, head, reviewer) => readEqualPatchApproval(url, head, { reviewer, run: ghAsync, patchIdOf: gitPatchId((input) => deps.execAsync("git", ["patch-id", "--stable"], { input, timeoutMs: PATCH_ID_TIMEOUT_MS })) }),
  } satisfies Partial<CodeHost>;
}

/**
 * The reads of a repository, its default branch, its merge queue and its stacks.
 * @param seams what the operations are made over
 * @param seams.deps the plugin's dependencies, counting their calls
 * @param seams.ghAsync the runner that does not hold the process still
 * @param seams.restAsync the same runner, its REST reads conditional on what was read before
 */
export function repositoryReadsOf({ deps, ghAsync, restAsync }: HostSeams) {
  return {
    readQueueFailure: (url, groupCommit) => readQueueFailureAsync(url, groupCommit, ghAsync),
    readDefaultBranchRed: (repository) => readDefaultBranchRedAsync(repository, ghAsync, deps.policy),
    readMergeFlow: (repository) => readMergeFlowAsync(repository, ghAsync),
    readRepoPath: (repository, path, ref) => readRepositoryPathAsync({ repository, path, ref }, ghAsync),
    canPushTo: (repository, from) => pushAccessOf(repository, from, deps.execAsync),
    stackMergeFactsOf: (url) => stackMergeFactsOfAsync(url, ghAsync),
    readStackSettles: createStackSettleReader(ghAsync),
    readReleasesHolding: createReleaseCommitsReader({ listing: restAsync, compare: ghAsync }),
  } satisfies Partial<CodeHost>;
}

/**
 * The reads of a repository's current name, the board's and the doctor's, and of whether it is archived.
 * @param seams what the operations are made over
 * @param seams.deps the plugin's dependencies, counting their calls
 * @param seams.ghAsync the runner that does not hold the process still
 * @param listingDirectory the workers' `gh` folder, which the doctor's read runs as
 */
export function nameReadsOf({ deps, ghAsync }: HostSeams, listingDirectory: string | undefined) {
  return {
    currentRepositoryName: (repository) => currentRepositoryName(repository, ghAsync),
    readRepositoryName: (repository) => readRepositoryName(repository, nameGh(deps, listingDirectory)),
    readArchiveState: (repository) => readArchiveState(repository, ghAsync),
  } satisfies Partial<CodeHost>;
}

/** The `gh` of one of the doctor's name reads over `dependencies` (HEY-75): guarded, so it is never sent with no token, and as the account in `directory` where one is named. */
const nameGh = (dependencies: HostSeams["deps"], directory: string | undefined): AsyncGh =>
  asyncGhRunner({ execAsync: guardedExecAsync(dependencies), outside: dependencies.outside }, { environment: directory === undefined ? {} : { GH_CONFIG_DIR: directory } });

/**
 * The reads of workflow runs and what they made.
 * @param seams what the operations are made over
 * @param seams.ghAsync the runner that does not hold the process still
 * @param seams.restAsync the same runner, its REST reads conditional on what was read before
 */
export function runReadsOf({ ghAsync, restAsync }: HostSeams) {
  const readRecentArtifacts = createArtifactFilesReader(ghAsync);
  return {
    readCiRun: (repository, runId) => readCiRunAsync(repository, runId, ghAsync),
    readRunArtifacts: (repository, runId, name) => readRunArtifactsAsync({ repository, runId, name }, ghAsync),
    readBranchCi: (repository, branch, settled) => readBranchCi(repository, branch, { settled, run: restAsync }),
    recentWorkflowRuns: (repository, limit, event) => recentWorkflowRuns({ repository, limit, event }, restAsync),
    readWorkflowStanding: (repository, workflow) => readWorkflowStanding(repository, workflow, restAsync),
    readArtifactFile: (repository, artifactName, fileName) => readArtifactFile({ repository, artifactName, fileName }, ghAsync),
    readArtifactFiles: (repository, artifactName, fileName) => readRecentArtifacts({ repository, artifactName, fileName }),
  } satisfies Partial<CodeHost>;
}

/** The line asks two lists of each repository in turn, so this many ETags covers 1000 repositories. */
const LINE_LISTS_KEPT = 2000;

/**
 * The read of the line for an organisation's jobs. Its lists keep ETags of their own, so that other reads do not push them out.
 * @param seams what the operations are made over
 * @param seams.ghAsync the runner that does not hold the process still
 * @param seams.counter told of each read GitHub answered with 304
 */
export function lineReadsOf({ ghAsync, counter }: HostSeams) {
  const rest = conditionalReads(ghAsync, counter, LINE_LISTS_KEPT);
  return {
    readJobLine: (organisation) => readJobLine(organisation, { run: ghAsync, rest }),
  } satisfies Partial<CodeHost>;
}

/**
 * The reads of checks by the addresses of their details.
 * @param seams what the operations are made over
 * @param seams.deps the plugin's dependencies, counting their calls
 * @param seams.ghAsync the runner that does not hold the process still
 */
export function checkReadsOf({ deps, ghAsync }: HostSeams) {
  return {
    readQueuedHead: (url, groupCommit) => readQueuedHead(url, groupCommit, ghAsync),
    readCheckLog: (detailsUrl, options) => readCheckLogAsync(detailsUrl, ghAsync, { log: deps.log, onNoAnswer: options?.onNoAnswer }),
    runsInProgress: (detailsUrls, head) => runsInProgressAsync(detailsUrls, head, ghAsync),
    readUsualDurations: (detailsUrl) => readUsualDurations(detailsUrl, ghAsync),
    readCheckProgress: (detailsUrl) => readCheckProgress(detailsUrl, ghAsync),
  } satisfies Partial<CodeHost>;
}

/**
 * The read of the login `gh` acts as. The account does not change while the board runs, so a login that was read is kept.
 * @param ghAsync the runner the login is asked through
 */
function ownLoginReadOf(ghAsync: AsyncGh): Required<CodeHost>["readOwnLogin"] {
  let ownLogin: string | null = null;
  return async () => (ownLogin ??= await readOwnLoginAsync(ghAsync));
}
