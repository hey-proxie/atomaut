// @ts-check
/**
 * A head whose only red is the refusal that its approval does not cover it (A11-549): the board starts the reviewer for it, reruns the refusal once the head is approved, and lists a stale approval no reviewer is working on.
 *
 * THE DEADLOCK (two pull requests of the org's main repository, A11-536 and A11-537, 2026-12-05/06, each stuck 10 hours or more). The reviewer approves head A, the worker pushes B, and `deliberateRefusals` (`merge-guard --ci-gate`,
 * `merge-guard/approval-head-rule.ts`) refuses B with `APPROVAL DOES NOT COVER THE HEAD`; `gate`, which needs it, goes red with it. The board starts a reviewer only on a head whose checks have settled green, and B can be green only
 * once a reviewer has approved it. Neither moved, and nothing listed the pull request.
 *
 * ONCE THE HEAD IS APPROVED THE BOARD RERUNS THE REFUSAL ({@link rerunCoveredRefusal}), since `ci.yml` does not run on a review event ("`gate` does not rerun on a review event"), once for each workflow run of a head and with at most
 * {@link MAX_RERUN_REFUSALS} refusals by the host for a head. While a hold is on, nothing is asked: the job would only refuse again.
 *
 * This module imports no module of the reviewer's gate (`reviewer-port.ts` loads those on demand): a board with no reviewer loads it all the same.
 */
import { workflowRunIdOf } from "../../ci/newest-check-run.ts";
import type { ReviewState } from "../../plugins/contracts/code-host/review.types.ts";
import { recordedHolds } from "../merge-holds/store.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { cancelledGateRuns } from "../pool-checks/pool-cancelled-gate.ts";
import { reviewVerdict } from "../reviewer-port/reviewer-port.ts";
import { areOtherChecksPassing, newestRefusalOf, REFUSAL_JOB, rerunCandidatesOf } from "./held-review-checks.ts";
import type { RerunCandidate } from "./held-review-checks.types.ts";
import type { PullWithState, RerunRecord } from "./pool-approval-coverage.types.ts";
import { memoryOf } from "./pool-approval-coverage/board-memory.ts";
import type { Rerun } from "./pool-approval-coverage/board-memory.types.ts";
import { holdLabelsOf, refusalCheckOf,SHORT_HEAD } from "./pool-approval-coverage/refusal-check.ts";
import { isApprovalOnly, isHoldOrApprovalOnly, reasonsAt } from "./pool-approval-coverage/refusal-reasons.ts";

/** How many times the host may refuse the rerun of a head's refusal before the board stops asking, as `pool-cancelled-gate.ts` bounds its own. */
export const MAX_RERUN_REFUSALS = 3;

/** The read of the cancelled runs leaves out no account's feedback: it asks nothing of the feedback. */
const NO_ACCOUNT = "";

/**
 * Once the reviewer's approval is posted at the head of `url` and the head is still red for approval coverage, or for the board's review hold that the approval ended, reruns the failed jobs of that run (`rerunFailedChecks`:
 * `deliberateRefusals` and the `gate` that needs it), so the approval turns the head green with no person acting (`ci.yml` does not run on a review event). `ctx` is the pool and `state` what it read of the pull request. One run a look, once
 * for each workflow run of a head: the next look finds the rerun running, or the head green. A refusal by the host is logged with its reason and asked again at the next look, up to {@link MAX_RERUN_REFUSALS} times for a head; then the board
 * says it stopped.
  * @param context The pool context.
 */
export async function rerunCoveredRefusal(context: PoolContext, url: string, state: ReviewState): Promise<void> {
  if (state.settled || !isApprovedHead(context, url, state) || holdLabelsOf(state).length > 0) return;
  const tried = triesOf(context, `${url}@${state.head}`);
  if ((tried.refused >= MAX_RERUN_REFUSALS) || (await isRefusedForAnother(context, state))) return;
  const job = await nextToRerun(context, { url, state }, tried.taken);
  if (job === null || await isRerunBlocked(context, { url, state }, job)) return;
  recordRerun(context, { url, head: state.head, run: job.run }, await rerunOf(context, job.detailsUrl));
}

/**
 * Whether a rerun of `job`, of the pull request `pull`, is held back: the pull request is not open on the host, the board's record does not let it ask, or the head is busy.
 * @param context The pool context.
 * @param pull The pull request, with its review state.
 * @param job The workflow run to rerun.
 */
async function isRerunBlocked(context: PoolContext, pull: PullWithState, job: RerunCandidate): Promise<boolean> {
  return (await context.codeHost.readPullState(pull.url)) !== "OPEN" || !isUnheld(context, pull.url) || await isHeadBusy(context, job.detailsUrl, pull.state.head);
}

/**
 * Whether the head of `state`, the pull request at `url` in the pool `ctx`, is approved: by the reviewer's review at it, or by an approval carried to it from an equal patch, which posts none.
 * @param context The pool context.
 */
function isApprovedHead(context: PoolContext, url: string, state: ReviewState): boolean {
  const verdict = reviewVerdict(state.reviews, state.head);
  return verdict === "convinced" || (verdict === null && context.reviewerMemory.carried.has(`${url}@${state.head}`));
}

/**
 * Whether the newest `deliberateRefusals` of the head of `state`, its log read through the pool `ctx`, failed for more than the board's hold and approval coverage (or its log cannot be read): no rerun of any run would turn the head green.
 * @param context The pool context.
 */
async function isRefusedForAnother(context: PoolContext, state: ReviewState): Promise<boolean> {
  const newest = newestRefusalOf(state);
  if (newest === null || !newest.failed) return false;
  return newest.detailsUrl === null || !isHoldOrApprovalOnly(await reasonsAt(context, newest.detailsUrl));
}

/**
 * The oldest workflow run of the head of `pull`, read through the pool `ctx`, that is not among `taken` and whose `deliberateRefusals` a rerun of the board's would mend, or null.
 * @param context The pool context.
 */
async function nextToRerun(context: PoolContext, pull: Readonly<PullWithState>, taken: readonly string[]): Promise<RerunCandidate | null> {
  for (const job of rerunCandidatesOf(pull.state)) {
    if (!taken.includes(job.run) && await isBoardRerun(context, pull, job)) return job;
  }
  return null;
}

/**
 * Whether a rerun would mend `job` of the pull request `pull`, read through the pool `ctx`, and it is the board's to ask: the cancelled-gate rerun has not got it.
 * @param context The pool context.
 */
async function isBoardRerun(context: PoolContext, pull: Readonly<PullWithState>, job: RerunCandidate): Promise<boolean> {
  if (!await isMendedByRerun(context, pull.state, job)) return false;
  return job.failed || !await isLeftToCancelledGate(context, pull.url, job);
}

/**
 * Whether a rerun of `job`, its log read through the pool `ctx`, would turn the head of `state` green once no hold is on: it was cancelled, or its refusal holds nothing but the board's hold and approval coverage, and no other check of the head is not green. A head red only for
 * approval coverage is judged as {@link refusalCheckOf} judges it, which excuses every check the branch does not require.
  * @param context The pool context.
 */
async function isMendedByRerun(context: PoolContext, state: ReviewState, job: RerunCandidate): Promise<boolean> {
  if (!job.failed) return areOtherChecksPassing(state);
  const reasons = await reasonsAt(context, job.detailsUrl);
  if (isApprovalOnly(reasons) && refusalCheckOf(state) !== null) return true;
  return isHoldOrApprovalOnly(reasons) && areOtherChecksPassing(state);
}

/**
 * Whether the cancelled `job` of the pull request at `url` is not for this rerun: the cancelled-gate rerun (`pool-cancelled-gate.ts`, asked for an approved, armed, BLOCKED pull request) takes its workflow run, or the host of the pool `ctx` cannot say, and then the next look asks again.
  * @param context The pool context.
 */
async function isLeftToCancelledGate(context: PoolContext, url: string, job: RerunCandidate): Promise<boolean> {
  const read = await context.codeHost.readPullFeedback(url, NO_ACCOUNT);
  return read === null || cancelledGateRuns(read).some((detailsUrl) => String(workflowRunIdOf({ detailsUrl })) === job.run);
}

/**
 * Whether the record of held pull requests of the pool `ctx` can be read and has no hold on `url`.
 * @param context The pool context.
 */
function isUnheld(context: PoolContext, url: string): boolean {
  const held = recordedHolds(context.settings.stateDir);
  return held !== null && held[url] === undefined;
}

/**
 * Whether the pool `ctx`'s code host says a run of the workflow `detailsUrl` belongs to has not completed at `head`, or could not say. A rerun joins the workflow's concurrency group and cancels a sibling run still running (as `pool-cancelled-gate.ts`
 * found), so the board reruns only on a quiet head and asks again at the next look. A host without `runsInProgress` is read as one that cannot tell, and quiet, as that module reads it.
  * @param context The pool context.
 */
async function isHeadBusy(context: PoolContext, detailsUrl: string, head: string): Promise<boolean> {
  try {
    const answer = await context.codeHost.runsInProgress?.([detailsUrl], head);
    return answer !== undefined && answer !== false;
  } catch {
    return true;
  }
}

/**
 * Asks the pool `ctx`'s code host to rerun what failed of the run `detailsUrl` names (`rerunFailedChecks`): why it refused, or null once they are rerun. A call that threw is a refusal.
 * @param context The pool context.
 */
async function rerunOf(context: PoolContext, detailsUrl: string): Promise<string | null> {
  try {
    return await context.codeHost.rerunFailedChecks([detailsUrl]);
  } catch (error) {
    return messageOf(error);
  }
}

/**
 * Keeps what the host answered (`refused`: why it refused, or null when it took the rerun) for the workflow run `pull.run` of `pull`'s head in the pool `ctx`'s memory, and says it in the board's log.
 * @param context The pool context.
 */
function recordRerun(context: PoolContext, pull: Readonly<RerunRecord>, refused: string | null): void {
  const key = `${pull.url}@${pull.head}`;
  const tried = triesOf(context, key);
  const next = refused === null ? { ...tried, taken: [...tried.taken, pull.run] } : { ...tried, refused: tried.refused + 1 };
  memoryOf(context).reruns.set(key, next);
  log(`${pull.url}: ${rerunWords(pull.head, refused, next.refused)}`);
}

/** What the board says of a rerun of the refusal at `head`: taken when `refused` is null, else refused for that reason, the `refusals`-th time. PURE. */
function rerunWords(head: string, refused: string | null, refusals: number): string {
  const shown = head.slice(0, SHORT_HEAD);
  if (refused === null) return `the head ${shown} is approved, so ${REFUSAL_JOB} and the checks that need it were rerun`;
  const then = refusals >= MAX_RERUN_REFUSALS ? `the board stops asking for this head after ${MAX_RERUN_REFUSALS} refusals` : "asked again at the next look";
  return `the rerun of ${REFUSAL_JOB} at ${shown} was refused (${refused}); ${then}`;
}

/**
 * What the pool `ctx`'s board asked of the host for the head under `key` (`url@head`): nothing yet when it asked none.
 * @param context The pool context.
 */
function triesOf(context: PoolContext, key: string): Rerun {
  return memoryOf(context).reruns.get(key) ?? { taken: [], refused: 0 };
}
