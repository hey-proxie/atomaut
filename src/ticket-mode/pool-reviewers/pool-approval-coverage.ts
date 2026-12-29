// @ts-check
/**
 * A head whose only red is the refusal that its approval does not cover it (A11-549): the board starts the reviewer for it, reruns the refusal once the head is approved, and lists a stale approval no reviewer is working on.
 *
 * THE DEADLOCK (two pull requests of the org's main repository, A11-536 and A11-537, 2026-12-05/06, each stuck 10 hours or more). The reviewer approves head A, the worker pushes B, and `deliberateRefusals` (`merge-guard --ci-gate`,
 * `merge-guard/approval-head-rule.ts`) refuses B with `APPROVAL DOES NOT COVER THE HEAD`; `gate`, which needs it, goes red with it. The board starts a reviewer only on a head whose checks have settled green, and B can be green only
 * once a reviewer has approved it. Neither moved, and nothing listed the pull request.
 *
 * THE BOARD READS THE REFUSAL'S REASON, NEVER THE CHECK'S NAME. A red `deliberateRefusals` is also a hold, a head that is not the branch tip, a tests-first refusal. {@link isOnlyApprovalRed} reads the log of the job, takes the reasons of its
 * `REFUSING to auto-arm` block, and answers true only when every one of them is `APPROVAL_NOT_COVERING_HEAD` by `reasonKind`, the classification `merge-guard` already owns, and no other check of the head is red or running (a check the branch
 * does not require and that failed holds nothing, as it does for `settled`). A log that cannot be read, or has no such block, is not approval-only.
 *
 * THE BOARD'S OWN HOLD MAKES THE SAME CIRCLE (HEY-391): `deliberateRefusals` waits while `hold:board` is on and then fails, a review's hold ends only with an approval (HEY-371), and no reviewer started on an unsettled head. So
 * {@link isWaitingOnlyForReview} also answers true for a head the board holds for a review, an ask or `disarm` (HEY-468: a hold keeps a pull request from merging, not from review), with no other hold, where nothing but that job and its `gate` is not green. It answers true too once such a hold has ended and left its failed refusal behind, since `arm` ends a hand hold before the head is approved.
 *
 * ONCE THE HEAD IS APPROVED THE BOARD RERUNS THE REFUSAL ({@link rerunCoveredRefusal}), since `ci.yml` does not run on a review event ("`gate` does not rerun on a review event"), once for each workflow run of a head and with at most
 * {@link MAX_RERUN_REFUSALS} refusals by the host for a head. While a hold is on, nothing is asked: the job would only refuse again.
 *
 * THE DETECTOR ({@link syncApprovalCoverage}) lists what this does not unstick, whatever the cause: a pull request whose newest approval by the reviewer is at an older commit than its head, with no review at the head and no reviewer started
 * for it, for more than `needs_attention`'s {@link STUCK_MINUTES}. The clock is read from GitHub, the head's first check run to start (CI starting on the head is the push), so a restart of the board neither loses nor restarts it.
 *
 * This module imports no module of the reviewer's gate (`reviewer-port.ts` loads those on demand): a board with no reviewer loads it all the same.
 */
import { LOG_TIMESTAMP, withoutColour } from "../../ci/ci-log-lines.ts";
import { newestPerName, normaliseConclusion, workflowRunIdOf, ZERO_DATE } from "../../ci/newest-check-run.ts";
import type { RollupEntry } from "../../ci/newest-check-run.types.ts";
import { BOARD_HOLDER, HOLD_PREFIX, holdersOf } from "../../holds/hold-label.ts";
import { STUCK_MINUTES } from "../../mcp/needs-attention.ts";
import { reasonKind } from "../../merge-guard/reason-kind.ts";
import type { CheckLogOptions, Review, ReviewState } from "../../plugins/contracts/code-host.types.ts";
import { brokenChecks, HOLD_OWN_JOBS } from "../../pulls/red-pr.ts";
import { loadSignals, setSignals } from "../board-signals/store.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { recordedHolds } from "../merge-holds/store.ts";
import { isBoardStopping, untilStop } from "../pool/board-stop.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { heldBy } from "../pool/standoff/pool-standoff.ts";
import { cancelledGateRuns } from "../pool-checks/pool-cancelled-gate.ts";
import { readAnswered, readMissed } from "../repeated-reads/board-reads.ts";
import { isReviewerAuthor, isReviewPostedAt, reviewVerdict } from "../reviewer-port/reviewer-port.ts";
import { repositoryLead } from "../ticketless-pulls/detect.ts";
import { reviewedRepositories } from "../ticketless-pulls/sweep.ts";
import type { WatchedRepositories } from "../ticketless-pulls/sweep.types.ts";
import { areOtherChecksPassing, BOARD_HOLD_REASON, heldRefusalOf, HOLDS_NOTHING, newestRefusalOf, REFUSAL_JOB, rerunCandidatesOf } from "./held-review-checks.ts";
import type { RerunCandidate } from "./held-review-checks.types.ts";
import type { Looked, Memory, PullWithState, Reading, RefusalCheck, RefusalDetails, Rerun, RerunRecord } from "./pool-approval-coverage.types.ts";

/** How many times the host may refuse the rerun of a head's refusal before the board stops asking, as `pool-cancelled-gate.ts` bounds its own. */
export const MAX_RERUN_REFUSALS = 3;

const MINUTE_MS = 60_000;

/** The read of the cancelled runs leaves out no account's feedback: it asks nothing of the feedback. */
const NO_ACCOUNT = "";

/** How much of a commit the board's words name. */
const SHORT_HEAD = 8;

/** The first line of the refusal block `merge-guard --ci-gate` prints: `REFUSING to auto-arm #<n>:`, one reason a line after it. */
const REFUSAL_HEADER = /^REFUSING to auto-arm #\S+:$/;

/** How long a log that could not be read waits before it is read again: the early pass looks every minute, and a log GitHub refuses (expired, forbidden) would be asked for at every look. */
const UNREAD_ASK_AGAIN_MS = 5 * 60_000;

/** The reason kind `merge-guard`'s `reasonKind` gives a refusal for an approval that does not cover the head. */
const APPROVAL_KIND = "APPROVAL_NOT_COVERING_HEAD";






const memories = new WeakMap<PoolContext, Memory>();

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

/** The `hold:` labels on the pull request of `state`, or none when the host names no labels. PURE. */
function holdLabelsOf(state: ReviewState): string[] {
  return Array.isArray(state.view.labels) ? holdersOf(state.view.labels as string[]) : [];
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
 * Whether the unsettled head of `state`, the pull request at `url` in the pool `ctx`, may be reviewed: its checks that are not green wait for that review, either directly ({@link isOnlyApprovalRed}) or through the board's own hold, or the refusal one left behind ({@link isHeldForReviewOnly}).
 * False for a settled head, which needs no such reading.
  * @param context The pool context.
 */
export async function isWaitingOnlyForReview(context: PoolContext, url: string, state: ReviewState): Promise<boolean> {
  return await isOnlyApprovalRed(context, state) || await isHeldForReviewOnly(context, url, state);
}

/**
 * Whether the head of `state`, the pull request at `url` in the pool `ctx`, is kept from green by the board's own hold alone: nothing but `deliberateRefusals` and its `gate` is not green, and either that hold is on ({@link isBoardOwnHold}) and
 * a `deliberateRefusals` that failed did so for that hold, or for approval coverage, and nothing else (a running or cancelled one has no reason to read), or the hold has ended and left a failed one behind ({@link isLeftByEndedHold}) with those reasons.
  * @param context The pool context.
 */
export async function isHeldForReviewOnly(context: PoolContext, url: string, state: ReviewState): Promise<boolean> {
  if (state.settled) return false;
  const refusal = heldRefusalOf(state);
  if (refusal === null) return false;
  const isOn = isBoardOwnHold(context, url, state);
  if (isOn && !refusal.failed) return true;
  if (!isOn && !(refusal.failed && isLeftByEndedHold(context, url, state))) return false;
  return refusal.detailsUrl !== null && isHoldOrApprovalOnly(await reasonsAt(context, refusal.detailsUrl));
}

/**
 * Whether the only `hold:` label of `state` is the board's and the record of the pool `ctx` says the board holds `url` for a review, a parked run's ask, `disarm` or on purpose, and no person holds it on the code host. A record that cannot be read is a no.
 * @param context The pool context.
 */
function isBoardOwnHold(context: PoolContext, url: string, state: ReviewState): boolean {
  if (holdLabelsOf(state).join(',') !== `${HOLD_PREFIX}${BOARD_HOLDER}`) return false;
  const hold = recordedHolds(context.settings.stateDir)?.[url];
  if (hold === undefined || hold.person !== undefined) return false;
  return hold.review !== undefined || hold.ask !== undefined || hold.byHand !== undefined || hold.onPurpose !== undefined;
}

/**
 * Whether nothing holds the pull request at `url` any more: the host names the labels of `state` and none is a `hold:` label, and the record of the pool `ctx` can be read and has none for it.
 * @param context The pool context.
 */
function isLeftByEndedHold(context: PoolContext, url: string, state: ReviewState): boolean {
  if (!Array.isArray(state.view.labels) || holdLabelsOf(state).length > 0) return false;
  const held = recordedHolds(context.settings.stateDir);
  return held !== null && held[url] === undefined;
}

/**
 * Whether the head of `state`, read by the pool `ctx`, is red ONLY because its approval does not cover it: nothing is pending, nothing but `deliberateRefusals` and its `gate` (and the checks that are not required) is red, and the log of the
 * failing `deliberateRefusals` job holds at least one reason and nothing but `APPROVAL_NOT_COVERING_HEAD` reasons (`reasonKind`). False for a hold, a head that is not the branch tip, a tests-first refusal, a reason `reasonKind` does not know, a
 * log that cannot be read and one with no refusal block.
  * @param context The pool context.
 */
export async function isOnlyApprovalRed(context: PoolContext, state: ReviewState): Promise<boolean> {
  if (state.settled) return false;
  const detailsUrl = refusalCheckOf(state)?.detailsUrl;
  if (detailsUrl === null || detailsUrl === undefined) return false;
  return isApprovalOnly(await reasonsAt(context, detailsUrl));
}

/** Whether `reason` is a refusal for an approval that does not cover the head. PURE. */
const isApprovalReason = (reason: string): boolean => reasonKind(reason) === APPROVAL_KIND;

/** Whether `reasons` are at least one and all for approval coverage. PURE. */
const isApprovalOnly = (reasons: readonly string[]): boolean => reasons.length > 0 && reasons.every(isApprovalReason);

/** Whether `reasons` are at least one and each is the board's hold or approval coverage. PURE. */
const isHoldOrApprovalOnly = (reasons: readonly string[]): boolean => reasons.length > 0 && reasons.every((reason) => BOARD_HOLD_REASON.test(reason) || isApprovalReason(reason));

/**
 * The refusal reasons of the job at `detailsUrl`, read through the pool `ctx`; none when the log cannot be read. A log is read once per job and its reasons kept for the life of the process. A log that could not be read is not kept, and is asked
 * for again after {@link UNREAD_ASK_AGAIN_MS}.
  * @param context The pool context.
 */
async function reasonsAt(context: PoolContext, detailsUrl: string): Promise<readonly string[]> {
  const { reasons, unreadAt } = memoryOf(context);
  const kept = reasons.get(detailsUrl);
  if (kept !== undefined) return kept;
  return context.now() - (unreadAt.get(detailsUrl) ?? -Infinity) < UNREAD_ASK_AGAIN_MS ? [] : readReasons(context, detailsUrl);
}

/**
 * The reasons of the log at `detailsUrl`, read now through the pool `ctx` and kept; none, noted as unread, when it cannot be read.
 * @param context The pool context.
 */
async function readReasons(context: PoolContext, detailsUrl: string): Promise<readonly string[]> {
  const { reasons, unreadAt } = memoryOf(context);
  const text = await readLog(context, detailsUrl);
  if (text === null) {
    unreadAt.set(detailsUrl, context.now());
    return [];
  }
  const read = refusalReasonsOf(text);
  reasons.set(detailsUrl, read);
  return read;
}

/**
 * The log behind `detailsUrl` as the pool `ctx`'s code host reads it, or null when the host could not read it (said in the board's log when it threw).
 * @param context The pool context.
 */
async function readLog(context: PoolContext, detailsUrl: string): Promise<string | null> {
  const key = `approval-log ${detailsUrl}`;
  const onNoAnswer = (why: string): void => readMissed(context, { key, service: "github", words: `the log of ${REFUSAL_JOB} on ${detailsUrl} could not be read (${why}), so whether only an approval holds it is not known; it is asked again`, undone: "a refusal for approval is not told from its job's log", everyMs: UNREAD_ASK_AGAIN_MS });
  try {
    return await answeredLog(context, detailsUrl, onNoAnswer);
  } catch (error) {
    log(`the log of ${REFUSAL_JOB} on ${detailsUrl} could not be read: ${messageOf(error)}`);
    return null;
  }
}

/** The log behind `detailsUrl`, with a read that gave text told to the rule of repeated reads. It asks the code host of `context`, which tells `onNoAnswer` of a read with no answer. */
async function answeredLog(context: PoolContext, detailsUrl: string, onNoAnswer: CheckLogOptions["onNoAnswer"]): Promise<string | null> {
  const text = await context.codeHost.readCheckLog(detailsUrl, { onNoAnswer });
  if (text !== null) readAnswered(context, `approval-log ${detailsUrl}`);
  return text;
}

/**
 * The failing `deliberateRefusals` check of `state`'s head when nothing else holds it, or null. It is red by the org's decider, and every other check has concluded and passed, bar the `gate` that aggregates it and the checks that are not required
 * (`state.unrequiredRed`, which hold nothing, A11-175). A check list the host could not read whole (`state.view.checksCut`) holds the head too: what it does not show may be red or running. A check still running, cancelled or errored holds the head: this is stricter than `settled`, which sets a cancelled duplicate of a passed run aside. It reads no log. PURE.
 */
export function refusalCheckOf(state: ReviewState): RefusalCheck | null {
  if (state.view.checksCut !== undefined) return null;
  const rollup = newestPerName(rollupOf(state));
  const refusal = rollup.find((check) => nameOf(check) === REFUSAL_JOB);
  if (refusal === undefined || !isRed(refusal)) return null;
  const excused = new Set([...HOLD_OWN_JOBS, ...(state.unrequiredRed ?? [])]);
  if (rollup.some((check) => !excused.has(nameOf(check)) && !HOLDS_NOTHING.includes(normaliseConclusion(String(check.conclusion ?? "")) ?? ""))) return null;
  const { detailsUrl } = refusal as RefusalDetails;
  return { detailsUrl: typeof detailsUrl === "string" ? detailsUrl : null };
}

/**
 * The reasons of the last `REFUSING to auto-arm` block of a `deliberateRefusals` job's `jobLog`, without the colour codes, the runner's timestamps or the `- ` that opens each; none when the log holds no such block. A reason runs over several lines,
 * and only its first starts with `- `, so a continuation line is never read as a reason. PURE.
 */
export function refusalReasonsOf(jobLog: string): string[] {
  const lines = withoutColour(jobLog).split("\n").map((line) => line.replace(LOG_TIMESTAMP, "").trim());
  const header = lines.map((line) => REFUSAL_HEADER.test(line)).lastIndexOf(true);
  return header === -1 ? [] : lines.slice(header + 1).filter((line) => line.startsWith("- ")).map((line) => line.slice(2));
}

/**
 * Asks the pool `ctx`'s code host to rerun the failed jobs of the run `detailsUrl` names: why it refused, or null once they are rerun. A call that threw is a refusal.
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

/**
 * The memory of the pool `ctx`, made on first use: no field of the pool's context holds it, so the pool's shape is unchanged.
 * @param context The pool context.
 */
function memoryOf(context: PoolContext): Memory {
  const kept = memories.get(context);
  if (kept !== undefined) return kept;
  const made = { reasons: new Map<string, readonly string[]>(), unreadAt: new Map<string, number>(), reruns: new Map<string, Rerun>() };
  memories.set(context, made);
  return made;
}

/**
 * The words the board's log says when a reviewer starts for the unsettled head of `state`, the pull request at `url` in the pool `ctx`: which of the two circles it breaks.
 * @param context The pool context.
 */
export async function startedUnsettledWords(context: PoolContext, url: string, state: ReviewState): Promise<string> {
  const why = await isOnlyApprovalRed(context, state) ? `whose only red is ${REFUSAL_JOB} refusing for approval coverage` : `whose checks that are not green wait only for the board's own hold`;
  return `${url}: the reviewer started for ${state.head.slice(0, SHORT_HEAD)}, ${why}`;
}

/**
 * Writes the `approval-coverage` signals of the board `ctx`: each open pull request of the reviewer's repositories (`reviewedRepositories`, or `repositoriesOf` where a test names them) that {@link approvalCoverageSignal} lists. Only a board
 * with a reviewer reads them, as the reviewer's own sweep does. A pull request of an outside author and a draft are left out, as the ticketless sweep leaves them: they wait on their author. A READ THAT FAILED IS A STATED UNKNOWN, NOT A CLEAR:
 * a repository whose list, or a pull request whose state, could not be read keeps the signal the last sweep wrote for it.
  * @param context The pool context.
 */
export async function syncApprovalCoverage(context: PoolContext, repositoriesOf: WatchedRepositories = reviewedRepositories): Promise<void> {
  const { stateDir: stateDirectory } = context.settings;
  const last = loadSignals(stateDirectory).filter(({ kind }) => kind === "approval-not-covering-head");
  if (context.reviewer === undefined) {
    if (last.length > 0) setSignals(stateDirectory, "approval-coverage", []);
    return;
  }
  const signals: BoardSignal[] = [];
  const repositories = await repositoriesOf(context);
  for (const repository of untilStop(repositories)) signals.push(...(await repositorySignals(context, last, repository)));
  if (!isBoardStopping()) setSignals(stateDirectory, "approval-coverage", signals);
}

/**
 * The signals of `repository`'s open pull requests on the board `ctx`; `last`, the ones the last sweep wrote, are kept for it when its list could not be read.
 * @param context The pool context.
 */
async function repositorySignals(context: PoolContext, last: readonly BoardSignal[], repository: string): Promise<BoardSignal[]> {
  const urls = await context.codeHost.openPullUrlsOf(repository);
  if (urls === null) return last.filter(({ reason }) => reason.startsWith(repositoryLead(repository)));
  const signals: BoardSignal[] = [];
  for (const url of untilStop(urls)) signals.push(...signalOf(last, url, await readPull(context, url)));
  return signals;
}

/** The signal `reading` of the pull request at `url` comes to, as a list of one or none: the one in `last` for it when the reading is unknown. PURE. */
function signalOf(last: readonly BoardSignal[], url: string, reading: Reading): BoardSignal[] {
  const signal = reading === "unknown" ? last.find(({ reason }) => reason.startsWith(coverageLead(url))) : reading.signal;
  return signal === undefined || signal === null ? [] : [signal];
}

/**
 * What the pull request at `url` comes to on the board `ctx`: unknown when its review state could not be read, no signal for an outside author's or a draft, else {@link approvalCoverageSignal}.
 * @param context The pool context.
 */
async function readPull(context: PoolContext, url: string): Promise<Reading> {
  const state = await context.codeHost.readReviewState(url);
  if (state === null) return "unknown";
  if (state.trust !== "inside" || state.view.isDraft === true) return { signal: null };
  const key = `${url}@${state.head}`;
  const started = context.reviewerStarted.has(key) || context.reviewerMemory.carried.has(key);
  return { signal: approvalCoverageSignal({ url, state, started, key: heldBy(context, url)?.ticket.key ?? null }, context.now()) };
}

/**
 * The `approval-not-covering-head` signal for `pull` at `now`, or null: its newest approval by the reviewer is at another commit than its head, no review is posted at the head, no reviewer has started for it (`pull.started`), and that has stood
 * for more than {@link STUCK_MINUTES}, counted from the head's first check run to start, or from the approval's time when no check run has started (the plan's decision). PURE.
 */
export function approvalCoverageSignal(pull: Looked, now: number): BoardSignal | null {
  const { url, state } = pull;
  const approval = newestApproval(state.reviews);
  if (approval === null || isCovered(pull, approval)) return null;
  const since = firstCheckStart(state) ?? approval.at;
  if (now - since <= STUCK_MINUTES * MINUTE_MS) return null;
  const reason = `${coverageLead(url)}${approval.commit.slice(0, SHORT_HEAD)}, its head is ${state.head.slice(0, SHORT_HEAD)}, and no reviewer has started for the head`;
  return { kind: "approval-not-covering-head", key: pull.key, since, reason, act: "no board action: a reviewer starts for a head whose checks are green, or not green only while they wait for the review (approval coverage, or the board's review hold); if the head is red for another reason, fix that, and if it is not, approve the head and rerun its failed checks" };
}

/** Whether the head of `pull` needs no reviewer: `approval` covers it, a reviewer has started for it, or a review is posted at it. PURE. */
function isCovered(pull: Looked, approval: Review): boolean {
  return approval.commit === pull.state.head || pull.started || isReviewPostedAt(pull.state.reviews, pull.state.head);
}

/** The newest approval the reviewer posted on any commit of `reviews`, or null when it posted none. PURE. */
function newestApproval(reviews: readonly Review[]): Review | null {
  const approvals = reviews.filter((review) => isReviewerAuthor(review.author) && review.state === "APPROVED");
  let newest: Review | null = null;
  for (const review of approvals) if (newest === null || review.at > newest.at) newest = review;
  return newest;
}

/** When the earliest check run of `state`'s head started, in epoch milliseconds, or null when none says: CI starting on the head is the push. PURE. */
function firstCheckStart(state: ReviewState): number | null {
  const starts = rollupOf(state).map(startOf).filter(Number.isFinite);
  return starts.length === 0 ? null : Math.min(...starts);
}

/** When `check` started, in epoch milliseconds, or NaN when it says none (a run still queued reports the zero date). PURE. */
function startOf(check: RollupEntry): number {
  return typeof check?.startedAt === "string" && check.startedAt !== ZERO_DATE ? Date.parse(check.startedAt) : NaN;
}

/** The words every signal of this source about the pull request at `url` begins with, so the sweep can find the last one it wrote for it. PURE. */
function coverageLead(url: string): string {
  return `${pullLabel(url)} was approved at `;
}

/** The checks of the pull request in `state` as the host read it (`state.view.statusCheckRollup`), or none when it names none. PURE. */
function rollupOf(state: ReviewState): RollupEntry[] {
  return Array.isArray(state.view.statusCheckRollup) ? state.view.statusCheckRollup : [];
}

/** The name `check` goes by in the rollup. PURE. */
function nameOf(check: RollupEntry): string {
  return String(check?.name ?? "");
}

/** Whether `check` is red, as the org's one decider reads it (`red-pr.ts`), with no hold excusing any job. PURE. */
function isRed(check: RollupEntry): boolean {
  return brokenChecks({ statusCheckRollup: [check] }, { holdStands: () => false }).length > 0;
}
