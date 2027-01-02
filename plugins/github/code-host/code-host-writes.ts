/** The writes the GitHub code host makes, every one through the asynchronous runner. */
import type { RefreshOptions } from "../../../src/plugins/contracts/allowances.types.ts";
import type { CodeHost } from "../../../src/plugins/contracts/code-host.types.ts";
import { rerunFailedChecksAsync, runsOf } from "../checks/check-runs.ts";
import { asyncGhRunner } from "../gh.ts";
import { isPullRequestHeldAsync, isPullRequestReleasedAsync } from "../merge-flow/merge-queue.ts";
import { isReasonLabelledAsync } from "../merge-flow/merge-queue/reason-label.ts";
import { updateBranchAsync } from "../merge-flow/update-branch.ts";
import { closePullAsync, commentOnPullAsync } from "../pulls/close-pull.ts";
import { pullOf as pullAt } from "../pulls/pull-feedback/pull-address.ts";
import { setPullNoticeAsync } from "../pulls/pull-notice.ts";
import { isNowDraftAsync, isNowUndraftedAsync } from "../pulls/set-draft.ts";
import { readReviewClaims, writeReviewClaim } from "../reviews/review-claims.ts";
import { requestStackMergeAsync } from "../stack/stack-merge.ts";
import { sweepRetargetsAsync } from "../stack/stack-retarget.ts";
import { cancelRunsAsync } from "../workflow-runs/cancel-runs.ts";
import { rerunRunsAsync } from "../workflow-runs/rerun-runs.ts";
import type { HostSeams } from "./code-host-seams.ts";

/**
 * The writes to pull requests. Each drops what was read of the repositories it touches, and `refreshPull` forgets one pull request.
 * @param seams what the operations are made over
 * @param seams.ghAsync the runner that does not hold the process still
 * @param seams.writingAsync the same, for a write that answers a promise
 * @param seams.snapshots what remembers the pull requests, one of which `refreshPull` forgets
 */
export function pullWritesOf({ ghAsync, writingAsync, snapshots }: HostSeams) {
  return {
    holdFromQueue: (url, on) => writingAsync(repositoriesOf(url), () => (on ? isPullRequestHeldAsync(url, ghAsync) : isPullRequestReleasedAsync(url, ghAsync))),
    sweepRetargets: (sweep) => writingAsync(sweep.urls.flatMap(repositoriesOf), () => sweepRetargetsAsync(sweep, ghAsync)),
    requestStackMerge: (request) => writingAsync([request.repo], () => requestStackMergeAsync(request, ghAsync)),
    updateBranch: (url, expectedHead) => writingAsync(repositoriesOf(url), () => updateBranchAsync(url, expectedHead, ghAsync)),
    closePull: (url, comment) => writingAsync(repositoriesOf(url), () => closePullAsync(url, comment, ghAsync)),
    commentOnPull: (url, comment) => writingAsync(repositoriesOf(url), () => commentOnPullAsync(url, comment, ghAsync)),
    setDraft: (url, isDraft) => writingAsync(repositoriesOf(url), () => (isDraft ? isNowDraftAsync(url, ghAsync) : isNowUndraftedAsync(url, ghAsync))),
    refreshPull: (url, options) => forgetOne(snapshots, url, options),
  } satisfies Partial<CodeHost>;
}

/**
 * What the board says on a pull request: its one notice, edited in place, and the label that says why it holds it.
 * @param seams what the operations are made over
 * @param seams.ghAsync the runner that does not hold the process still
 * @param seams.writingAsync the same, for a write that answers a promise
 */
export function noticeWritesOf({ ghAsync, writingAsync }: HostSeams) {
  return {
    setPullNotice: (url, notice) => writingAsync(repositoriesOf(url), () => setPullNoticeAsync(url, notice, ghAsync)),
    labelHoldReason: (url, change) => writingAsync(repositoriesOf(url), () => isReasonLabelledAsync(url, change, ghAsync)),
  } satisfies Partial<CodeHost>;
}

/**
 * Forgets what is held of the pull request at `url`, so its next read asks for it alone.
 * @param snapshots the snapshots that remember it
 * @param url the pull request's address
 * @param options how it is forgotten: `options.fromEvent` says an event named it
 */
function forgetOne(snapshots: HostSeams["snapshots"], url: string, options?: RefreshOptions): void {
  const pull = pullAt(url);
  if (pull !== null) snapshots.forget(`${pull.owner}/${pull.repo}`, pull.number, options);
}

/**
 * The repository of the pull request at `url`, as `owner/name` in a list, or an empty list when it is no pull request's address.
 * @param url the pull request's address
 */
function repositoriesOf(url: string): string[] {
  const pull = pullAt(url);
  return pull === null ? [] : [`${pull.owner}/${pull.repo}`];
}

/**
 * The reruns and cancels of checks. Each changes the checks of the heads it touches, so their repositories are dropped.
 * @param seams what the operations are made over
 * @param seams.ghAsync the runner that does not hold the process still
 * @param seams.writingAsync the same, for a write that answers a promise
 */
export function checkWritesOf({ ghAsync, writingAsync }: HostSeams) {
  return {
    rerunFailedChecks: (detailsUrls) => writingAsync(rerunRepositories(detailsUrls), () => rerunFailedChecksAsync(detailsUrls, ghAsync)),
    rerunRuns: (detailsUrls) => writingAsync(rerunRepositories(detailsUrls), () => rerunRunsAsync(detailsUrls, ghAsync)),
    cancelRuns: (detailsUrls) => writingAsync(rerunRepositories(detailsUrls), () => cancelRunsAsync(detailsUrls, ghAsync)),
  } satisfies Partial<CodeHost>;
}

/**
 * The repositories the checks at `detailsUrls` ran in.
 * @param detailsUrls the addresses of the checks' details
 */
function rerunRepositories(detailsUrls: readonly string[]): string[] {
  return runsOf(detailsUrls).map(({ repo }) => repo);
}

/**
 * The claim of a head for review. It is written as the reviewer role, and it changes no check a reader judges, so the snapshot is kept.
 * @param seams what the operations are made over
 * @param seams.deps the plugin's dependencies, counting their calls
 * @param seams.ghAsync the runner that does not hold the process still
 */
export function reviewClaimsOf({ deps, ghAsync }: HostSeams) {
  return {
    readReviewClaims: (repository, head) => readReviewClaims(repository, head, ghAsync),
    writeReviewClaim: (write) => writeReviewClaim(write, asyncGhRunner(deps, { environment: write.environment })),
  } satisfies Partial<CodeHost>;
}
