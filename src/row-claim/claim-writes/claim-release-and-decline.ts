/**
 * Gives a row back: who may decline it, the order of the writes a release makes, and the answer it returns.
 * The writes themselves are in `./claim-release-and-decline/`.
 */

import { REPO } from "../../project/project-identity.ts";
import { claimedObjects, claimStatus, fetchClaimComments } from "../claim-record-reading.ts";
import { defaultRun } from "../claim-runners-and-vocabulary.ts";
import { recordPredecessorGone, removeClaimedWorktree, removeOrKeepWorktree } from "../worktree/claim-worktree-removal.ts";
import { moveProjectStatus } from "./claim-project-status.ts";
import type { DeclineOptions, DeclineResult, DeclineVerdictInput, LandedAct, OwnershipStatus } from "./claim-release-and-decline.types.ts";
import { shouldRelabelForDecline } from "./claim-release-and-decline/decline-labels.ts";
import type { ReleaseInputs } from "./claim-release-and-decline/decline-labels.types.ts";
import { recordReleaseOnRow } from "./claim-release-and-decline/release-record.ts";
import { fetchLabels } from "./claim-release-and-decline/row-read.ts";

export { predecessorGonePath, recordPredecessorGone, removeClaimedWorktree, removeOrKeepWorktree } from "../worktree/claim-worktree-removal.ts";

/**
 * Gives a row back. A row dispatched or claimed and then declined returns to genuinely unclaimed and says so, rather than sitting `in-progress` with nobody obligated to un-label it.
 * It refuses to release a row this session does not hold, and a row with more than one session label, since removing them all could take back the other session's legitimate claim.
 * It restores the label the row carried before the claim, not always `ready`, because a row that was not ready would otherwise become invisible to the Ready queue; `DECLINED_FROM_READY_LABEL` is the only place that fact survives.
 * A `blockedReason` makes the decline a finding: the row is blocked, not merely ready again, and the reason goes in an issue comment, since a label carries no free text.
 * The worktree is removed first: a dirty one refuses the whole decline, so the claim record cannot disappear while uncommitted work survives untracked. Only the releasing session owns the worktree it removes.
 * A closed row has no lane to go back to, so `isClosed` wins over every other reason to add a label, and labels only come off.
 * `keepWorktree` leaves the recorded worktree in place, since a dirty tree from a stalled session would otherwise destroy its unpushed commits or refuse the decline entirely; the caller decides what becomes of the tree.
 * The recorded objects come from the claim comment, with the old label read only as a migration, and are read after the ownership check so a refused decline costs no call.
 * @param issueNumber the row
 * @param mySession the session declining the row
 * @param options the reads and writes it makes, all optional
 * @param options.run the function that runs commands
 * @param options.moveStatus moves the row's Status view
 * @param options.blockedReason why the row is blocked, when the decline is a finding
 * @param options.removeWorktree removes the recorded worktree
 * @param options.keepWorktree whether the recorded worktree stays
 * @param options.predecessorGone whether the caller asserts the predecessor is gone
 * @param options.answer the session that owes an answer, which releases the row to `answer:<session>` instead of `ready`
 * @param options.fetchComments reads the row's comments
 * @param options.recordGone records the predecessor as gone
 * @param options.tracker the tracker the row lives in, the first one when absent
 *
 * A row dispatched and then declined sits marked until someone releases it: a stale marker is visible and costs a question, while a double dispatch is invisible and costs a worker's evening.
 */
export function declineRow(issueNumber: number, mySession: string, options: DeclineOptions = {}): DeclineResult {
  const settings = withDeclineDefaults(options);
  if (settings.blockedReason && settings.answer) return { declined: false, reason: "--blocked and --answer are two different releases (a finding vs. a ruling owed); give one" };
  const repository = settings.tracker?.repo ?? REPO;
  const before = fetchLabels(issueNumber, { repo: repository });
  const status = claimStatus(before.labels);
  const ownershipReason = declineOwnershipReason(status, mySession);
  if (ownershipReason) return { declined: false, reason: ownershipReason };
  return releaseOwnedRow(issueNumber, { ...settings, mySession, before, status }, repository);
}

function withDeclineDefaults({ run = defaultRun, moveStatus = moveProjectStatus, blockedReason, removeWorktree = removeClaimedWorktree,
  fetchComments = fetchClaimComments, keepWorktree = false, predecessorGone = false, answer, recordGone = recordPredecessorGone, tracker }: DeclineOptions) {
  return { run, moveStatus, blockedReason, removeWorktree, fetchComments, keepWorktree, predecessorGone, answer, recordGone, tracker };
}

/**
 * Pure: may `mySession` decline this row at all, given its labels?
 * @param status the row's claim status
 * @param status.claimed whether the row is claimed
 * @param status.sessions the sessions holding it
 * @param mySession the session asking to decline
 * @returns a refusal reason, or `null` to proceed
 */
export function declineOwnershipReason(status: OwnershipStatus, mySession: string): string | null {
  if (!status.claimed) return "row is not claimed -- nothing to decline";
  if (status.sessions.length > 1) {
    return `row carries multiple session labels (${status.sessions.join(", ")}) -- an unresolved race, `
      + "not a single decline; resolve it by hand";
  }
  if (!status.sessions.includes(mySession)) {
    const by = status.sessions.length > 0 ? status.sessions.join(", ") : "someone (no session label recorded yet)";
    return `row is held by ${by}, not ${mySession} -- refusing to release a claim that is not this session's`;
  }
  return null;
}

type OwnedRow = ReturnType<typeof withDeclineDefaults> & Pick<ReleaseInputs, "mySession" | "before" | "status">;

function releaseOwnedRow(issueNumber: number, { fetchComments, ...owned }: OwnedRow, repository: string): DeclineResult {
  const recorded = claimedObjects({ labels: owned.before.labels, comments: fetchComments(issueNumber, { repo: repository }) });
  const landed: string[] = [];
  return withLandedWrites(issueNumber, landed, () => releaseRow(issueNumber, { ...owned, recorded, landed }));
}

/**
 * The part of `declineRow` from the worktree removal on; every write is recorded in `given.landed` as it succeeds, so a later failure can say what landed.
 * The release goes on the record, so the newest claim-record comment stops naming a worktree this call has just removed.
 * A label carries no free text, so the blocked reason goes in a comment a future reader can see.
 * @param issueNumber the row being released
 * @param release the release's inputs and the reads it made
 * @param release.run the function that runs commands
 * @param release.moveStatus moves the row's Status view
 * @param release.blockedReason why the row is marked blocked, when it is
 * @param release.removeWorktree removes the claimed worktree
 * @param release.keepWorktree whether the recorded worktree stays
 * @param release.predecessorGone whether the caller asserts the predecessor is gone
 * @param release.answer the session that owes an answer, when there is one
 * @param release.mySession the session releasing the row
 * @param release.before the row's state before the release
 * @param release.status the row's claim status
 * @param release.recorded the branch and worktree the claim recorded
 * @param release.recorded.branch the branch the claim recorded, when one was
 * @param release.recorded.worktree the worktree the claim recorded, when one was
 * @param release.recorded.nothing set when the claim named no git object
 * @param release.landed the writes made so far, appended as they succeed
 * @param release.recordGone records the predecessor as gone
 * @param release.tracker the tracker the row lives in, the first one when absent
 */
export function releaseRow(issueNumber: number, release: ReleaseInputs): DeclineResult {
  const { moveStatus, blockedReason, before, tracker } = release;
  const repository = tracker?.repo ?? REPO;
  const refusal = removeOrKeepWorktree(release);
  if (refusal !== null) return refusal;
  const isClosed = before.state === "CLOSED";
  const isRestoreReady = shouldRelabelForDecline(issueNumber, release, { isClosed, repo: repository });
  recordReleaseOnRow(issueNumber, release, { isClosed, repo: repository });
  return declineVerdict({ issueNumber, isClosed, restoreReady: isRestoreReady, blockedReason, moveStatus, tracker });
}

/**
 * Chooses the reply of a decline. A closed row is off the board's lanes, so nothing moves; a blocked row has no Status to move to, so only labels change.
 * `statusMoved` reads as "nothing needed moving", not "something moved". Unclaimed and Ready are the same state, so a decline moves the Status view back the way a claim moved it forward.
 * @param given the decline's inputs
 * @param given.issueNumber the row being declined
 * @param given.isClosed whether the row is closed
 * @param given.restoreReady whether the row goes back to Ready
 * @param given.blockedReason why the row is marked blocked, when it is
 * @param given.moveStatus moves the row's Status view
 * @param given.tracker the tracker the row lives in
 */
export function declineVerdict({ issueNumber, isClosed, restoreReady, blockedReason, moveStatus, tracker }: DeclineVerdictInput): DeclineResult {
  if (isClosed) return { declined: true, restoredReady: false, blocked: false, closed: true, statusMoved: true };
  if (!restoreReady) return { declined: true, restoredReady: false, blocked: Boolean(blockedReason), closed: false, statusMoved: true };
  const statusResult = moveStatus(issueNumber, "Ready", tracker ? { tracker } : {});
  if (statusResult.moved) return { declined: true, restoredReady: true, blocked: false, closed: false, statusMoved: true };
  return { declined: true, restoredReady: true, blocked: false, closed: false, statusMoved: false,
    notOnBoard: statusResult.notOnBoard, statusReason: statusResult.reason };
}

/**
 * Runs `act`, which pushes a description onto `landed` after each write it knows succeeded. A failure after at least one is re-thrown carrying that list, so the CLI reports what the row now holds rather than "could not determine"; a failure before any write propagates unchanged, since nothing was written.
 * @template T
 * @param issueNumber the row
 * @param landed the writes so far
 * @param act the writes to run
 */
export function withLandedWrites<T>(issueNumber: number, landed: string[], act: LandedAct<T>): T {
  try {
    return act();
  } catch (error) {
    if (landed.length === 0) throw error;
    throw Object.assign(new Error(`row-claim: #${issueNumber} WAS WRITTEN before a later step failed -- `
      + `landed: ${landed.join("; ")}. The step that failed: ${(error as Error).message}`, { cause: error }),
    { landed: [...landed] });
  }
}
