/**
 * Every `gh` call made on ticket mode's behalf goes through the one runner here, and every pull request read comes from one snapshot per repository, which every write drops.
 * The reads answer `null` for "could not ask", never for "there is none".
 */
import { fileURLToPath } from "node:url";
import type { ChangeRef, CodeHost, VerdictDoor } from "../../src/plugins/contracts/code-host.ts";
import type { PluginDeps } from "../../src/plugins/manifest.ts";
import { cancelRunsAsync } from "./cancel-runs.ts";
import { createCallCounter, countingDeps } from "./call-counter.ts";
import { readCiRunAsync, readRunArtifactsAsync } from "./ci-run.ts";
import { conditionalReads } from "./conditional-reads.ts";
import { createPullSnapshots } from "./pull-snapshot.ts";
import { readBranchCi } from "./ci-spend.ts";
import { readCheckLogAsync, rerunFailedChecksAsync, runsOf } from "./check-runs.ts";
import { readDefaultBranchRedAsync } from "./default-branch-checks.ts";
import { listenToPull, type ListenSpawn } from "./event-listen.ts";
import { asyncGhRunner, ghRunner } from "./gh.ts";
import { openPullUrlsOf } from "./open-pulls.ts";
import { createRepositories } from "./repositories.ts";
import { pullOf as pullAt, readOwnLoginAsync, readPullFeedback } from "./pull-feedback.ts";
import { readClosedWorkAsync, readOpenWorkAsync } from "./closed-work.ts";
import { readPullMerge } from "./pull-merge.ts";
import { readPullRecord } from "./pull-record.ts";
import { readRepoPathAsync } from "./repo-file.ts";
import { readMergeFlowAsync } from "./merge-flow.ts";
import { holdPullRequestAsync, readQueueFailureAsync, releasePullRequestAsync } from "./merge-queue.ts";
import { readMergedFindings } from "./merged-findings.ts";
import { repoCloneArgs, repoViewArgs } from "./repo-args.ts";
import { rerunRunsAsync, runsInProgressAsync } from "./rerun-runs.ts";
import { readReplies } from "./replies.ts";
import { createReviewReads } from "./reviews.ts";
import { pullsNamingAsync } from "./ticket-pulls.ts";
import { currentRepositoryName } from "./repository-name.ts";
import { openDependencyPulls } from "./dependency-pulls.ts";
import { readReviewClaims, writeReviewClaim } from "./review-claims.ts";
import { requestStackMergeAsync, stackMergeFactsOfAsync } from "./stack-merge.ts";
import { gitPatchId, PATCH_ID_TIMEOUT_MS, readEqualPatchApproval } from "./equal-patch-approval.ts";
import { sweepRetargetsAsync } from "./stack-retarget.ts";
import { readUsualDurations } from "./usual-durations.ts";
import { updateBranchAsync } from "./update-branch.ts";
import { closePullAsync, commentOnPullAsync } from "./close-pull.ts";
import { armedReasonOf, armMergeOf, type ArmMergeSeams } from "./rows/arming.ts";
import { createRows, type RowsRunners } from "./rows/index.ts";
import { gateRunner, runGhTogether } from "./rows/gate-runner.ts";
import { answeringRunnerWith, asyncRunnerWith, runnerWith } from "./rows/runners.ts";
import { createWrapper } from "./wrapper.ts";
import { readArtifactFile } from "./artifacts.ts";
import { recentWorkflowRuns } from "./workflow-runs.ts";
import { readWorkflowStanding } from "./workflow-standing.ts";
import { createStackSettleReader } from "./stack-settles.ts";

/** The verdict door and the program that installs it, shipped beside this file. */
const VERDICT_DOOR: VerdictDoor = {
  source: fileURLToPath(new URL("./reviewer/pr-review-verdict.sh", import.meta.url)),
  installer: fileURLToPath(new URL("./reviewer/install-reviewer-bin.sh", import.meta.url)),
};

const notYet = (operation: string, ref: ChangeRef): never => {
  throw new Error(`the GitHub plugin does not ${operation} yet (${ref.id})`);
};

/**
 * The GitHub code host, reading and moving pull requests through the plugin's `gh`. `settle` is how `armMerge` waits for a pull request that may have settled (a test gives none to wait for), and `settle.listenSpawn` what starts a listener's `gh` (a test starts none).
 * The account `gh` acts as does not change while the board runs, so a login that was read is kept. A rerun changes the checks of the heads it reruns, so their repositories are dropped on write.
 * EVERY OPERATION THE INSTANCE'S LOOP MAKES RUNS THROUGH `deps.execAsync` (the reads of its sweeps and the operations it makes on an event), so the loop goes on while GitHub answers, but `armMerge`, which nothing on the loop calls; `now` is the clock the shared answers are kept by.
 * The operations ticket mode does not make yet say so rather than guess: `readChange` answers `null`, since a caller that acts on it would act on a guess; `requestReview` throws, which the port defines as "the request could not be made"; and `subscribe` delivers nothing, since every reader here polls.
 * The claim is written as the reviewer role, and it changes no check a reader judges, so the snapshot is kept. `armMerge` reads the pull request back after the arm, since an arm that exited well is not "armed", and a pull request that merged or was queued meanwhile reads as armed.
 * @param rawDeps the plugin's dependencies
 * @param settle waits for a pull request that may have settled, and starts a listener's `gh`
 * @param now the clock the shared answers are kept by
 */
export function createCodeHost(rawDeps: PluginDeps, settle: ArmMergeSeams & Readonly<{ listenSpawn?: ListenSpawn }> = {}, now: () => number = Date.now): CodeHost {
  const counter = createCallCounter({ now, log: rawDeps.log });
  const deps = countingDeps(rawDeps, counter);
  const gh = ghRunner(deps);
  const ghAsync = asyncGhRunner(deps);
  const restAsync = conditionalReads(ghAsync, counter);
  const snapshots = createPullSnapshots({ gh: ghAsync, now });
  const reviews = createReviewReads({ snapshots, now });
  const stackSettles = createStackSettleReader(ghAsync);
  let ownLogin: string | null = null;
  const repositoriesOf = (url: string): string[] => { const pull = pullAt(url); return pull === null ? [] : [`${pull.owner}/${pull.repo}`]; };
  const { writing, writingAsync } = invalidatingWrites(snapshots);
  const rerunRepositories = (detailsUrls: readonly string[]): string[] => runsOf(detailsUrls).map(({ repo }) => repo);
  return {
    repoViewArgs,
    repoCloneArgs,
    readOwnLogin: async () => (ownLogin ??= await readOwnLoginAsync(ghAsync)),
    readPullFeedback: (url, self, alsoIgnore, reviewComments) => readPullFeedback(url, self, { snapshots, policy: deps.policy, alsoIgnore, reviewComments }),
    readQueueFailure: (url, groupCommit) => readQueueFailureAsync(url, groupCommit, ghAsync),
    holdFromQueue: (url, on) => writingAsync(repositoriesOf(url), () => (on ? holdPullRequestAsync(url, ghAsync) : releasePullRequestAsync(url, ghAsync))),
    readDefaultBranchRed: (repository) => readDefaultBranchRedAsync(repository, ghAsync, deps.policy),
    readMergeFlow: (repository) => readMergeFlowAsync(repository, ghAsync),
    readReplies: (url, request) => readReplies(url, request, snapshots),
    readReviewState: (url, options) => reviews.state(url, deps.policy, options),
    peekReviewState: (url) => reviews.peek(url),
    readPullState: (url) => reviews.pullState(url),
    readPullMerge: (url) => readPullMerge(url, ghAsync),
    readMergedFindings: (url) => readMergedFindings(url, snapshots, restAsync),
    readClosedWork: (url) => readClosedWorkAsync(url, ghAsync),
    readOpenWork: (url) => readOpenWorkAsync(url, ghAsync),
    readPullRecord: (url) => readPullRecord(url, snapshots, deps.policy),
    readRepoPath: (repository, path, ref) => readRepoPathAsync({ repository, path, ref }, ghAsync),
    openPullUrlsOf: (repository) => openPullUrlsOf(repository, snapshots),
    pullsNaming: (key, repositories) => pullsNamingAsync(key, repositories, ghAsync),
    currentRepositoryName: (repository) => currentRepositoryName(repository, ghAsync),
    openDependencyPulls: (repository) => openDependencyPulls(repository, snapshots),
    sweepRetargets: (sweep) => writingAsync(sweep.urls.flatMap(repositoriesOf), () => sweepRetargetsAsync(sweep, ghAsync)),
    stackMergeFactsOf: (url) => stackMergeFactsOfAsync(url, ghAsync),
    requestStackMerge: (request) => writingAsync([request.repo], () => requestStackMergeAsync(request, ghAsync)),
    readEqualPatchApproval: (url, head, reviewer) => readEqualPatchApproval(url, head, { reviewer, run: ghAsync, patchIdOf: gitPatchId((input) => deps.execAsync("git", ["patch-id", "--stable"], { input, timeoutMs: PATCH_ID_TIMEOUT_MS })) }),
    readCiRun: (repository, runId) => readCiRunAsync(repository, runId, ghAsync),
    readRunArtifacts: (repository, runId, name) => readRunArtifactsAsync({ repository, runId, name }, ghAsync),
    readBranchCi: (repository, branch, settled) => readBranchCi(repository, branch, { settled, run: restAsync }),
    recentWorkflowRuns: (repository, limit, event) => recentWorkflowRuns({ repository, limit, event }, restAsync),
    readWorkflowStanding: (repository, workflow) => readWorkflowStanding(repository, workflow, restAsync),
    readStackSettles: (repository, since) => stackSettles(repository, since),
    readArtifactFile: (repository, artifactName, fileName) => readArtifactFile({ repository, artifactName, fileName }, ghAsync),
    readCheckLog: (detailsUrl) => readCheckLogAsync(detailsUrl, ghAsync, deps.log),
    rerunFailedChecks: (detailsUrls) => writingAsync(rerunRepositories(detailsUrls), () => rerunFailedChecksAsync(detailsUrls, ghAsync)),
    rerunRuns: (detailsUrls) => writingAsync(rerunRepositories(detailsUrls), () => rerunRunsAsync(detailsUrls, ghAsync)),
    runsInProgress: (detailsUrls, head) => runsInProgressAsync(detailsUrls, head, ghAsync),
    cancelRuns: (detailsUrls) => writingAsync(rerunRepositories(detailsUrls), () => cancelRunsAsync(detailsUrls, ghAsync)),
    readUsualDurations: (detailsUrl) => readUsualDurations(detailsUrl, ghAsync),
    updateBranch: (url, expectedHead) => writingAsync(repositoriesOf(url), () => updateBranchAsync(url, expectedHead, ghAsync)),
    closePull: (url, comment) => writingAsync(repositoriesOf(url), () => closePullAsync(url, comment, ghAsync)),
    commentOnPull: (url, comment) => writingAsync(repositoriesOf(url), () => commentOnPullAsync(url, comment, ghAsync)),
    readReviewClaims: (repository, head) => readReviewClaims(repository, head, ghAsync),
    writeReviewClaim: (write) => writeReviewClaim(write, asyncGhRunner(deps, write.environment)),
    verdictDoor: VERDICT_DOOR,
    readChange: () => null,
    requestReview: (ref) => notYet("request a review", ref),
    armMerge: (ref) => {
      const { repo, number } = pullOf(ref);
      return writing([repo], () => {
        armMergeOf({ repo, number, run: gh }, settle);
        return armedReasonOf({ repo, number, run: gh }) !== null;
      });
    },
    subscribe: () => () => undefined,
    readCallCounts: () => counter.read(),
    refreshPull: (url) => writing(repositoriesOf(url), () => undefined),
    listenToPull: (url, listener) => listenToPull(url, listener, { env: deps.env, stateDir: deps.stateDir, count: (args) => counter.record(args), spawn: settle.listenSpawn }),
    wrapper: createWrapper(deps),
    repositories: createRepositories(deps),
    rows: createRows(deps.rows, rowsRunners(deps)),
  };
}

/**
 * The two ways a write is run: it drops what was read of the `repositories` it touched, however it ended, so the next read of them is a fresh one. `writingAsync` is for a write that answers a promise.
 * @param snapshots the snapshots whose reads a write drops
 */
function invalidatingWrites(snapshots: Pick<ReturnType<typeof createPullSnapshots>, "invalidate">) {
  const drop = (repositories: readonly string[]): void => { for (const repository of repositories) snapshots.invalidate(repository); };
  return {
    writing: <T>(repositories: readonly string[], write: () => T): T => writeThenDrop(drop, repositories, write),
    writingAsync: async <T>(repositories: readonly string[], write: () => Promise<T>): Promise<T> => writeThenDropAsync(drop, repositories, write),
  };
}

function writeThenDrop<T>(drop: (repositories: readonly string[]) => void, repositories: readonly string[], write: () => T): T {
  try {
    return write();
  } finally {
    drop(repositories);
  }
}

async function writeThenDropAsync<T>(drop: (repositories: readonly string[]) => void, repositories: readonly string[], write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } finally {
    drop(repositories);
  }
}

/**
 * The runners row mode's operations use when their caller hands none, and the work gate's executor's process. The first two let `gh`'s stderr through to this process's own, as `execFileSync` did for the callers that moved; the queue's takes the git
 * variables a hook sets off the environment of each call (the dispatcher is started from a worktree), the ones that are set when the call is made.
 * @param deps the plugin's dependencies
 */
function rowsRunners(deps: PluginDeps): RowsRunners {
  const echo = deps.log;
  return { ...ghRowsRunners(deps, echo), ...requestRowsRunners(deps) };
}

function ghRowsRunners(deps: PluginDeps, echo: PluginDeps["log"]): Pick<RowsRunners, "own" | "queue" | "within"> {
  return {
    own: ghRunner(deps, {}, { echo }),
    queue: ghRunner(deps, {}, { echo, withoutEnv: () => Object.keys(deps.env).filter((name) => name.startsWith("GIT_")) }),
    within: (timeoutMs, options) => ghRunner(deps, {}, { echo, timeoutMs, ...(options?.withoutGitEnv ? { withoutEnv: () => Object.keys(deps.env).filter((name) => name.startsWith("GIT_")) } : {}) }),
  };
}

function requestRowsRunners(deps: PluginDeps): Pick<RowsRunners, "gate" | "together" | "with" | "withAsync" | "withAnswer"> {
  return {
    gate: (options) => gateRunner(deps, options),
    together: (request) => runGhTogether(deps, request),
    with: (request) => runnerWith(deps, request),
    withAsync: (request) => asyncRunnerWith(deps, request),
    withAnswer: (request) => answeringRunnerWith(deps, request),
  };
}

/**
 * A change's address as the port spells it, `owner/name#number`.
 * @param ref the change's reference
 */
function pullOf(ref: ChangeRef): { repo: string; number: string } {
  const at = ref.id.lastIndexOf("#");
  if (at <= 0 || at === ref.id.length - 1) throw new Error(`a change of the GitHub plugin is addressed owner/name#number, not ${ref.id}`);
  return { repo: ref.id.slice(0, at), number: ref.id.slice(at + 1) };
}
