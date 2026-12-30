/**
 * Decides whether a session may take a row by its labels, and writes the claim: the label set and the record comment.
 * The checks run before the first write are in `./claim-decision-and-label-writes/pre-write-checks.ts`.
 */

import { CLAIM_LABEL } from "../../claims/claim-labels.ts";
import { rows } from "../../plugins/rows.ts";
import { REPO } from "../../project/project-identity.ts";
import { BACKLOG_LABEL, SESSION_PREFIX } from "../../project/project-vocabulary.ts";
import { DECLINED_FROM_READY_LABEL, READY_LABEL } from "../../queue/ready-label-audit.ts";
import { claimStatus } from "../claim-record-reading.ts";
import { claimGh,NOTHING_REASON } from "../claim-runners-and-vocabulary.ts";
import type { IssueClaim } from "../claim-runners-and-vocabulary.types.ts";
import { readStandIns } from "../eligibility/lane-stand-in.ts";
import { laneReason, runnerReason } from "../eligibility/runner-rule.ts";
import type { ClaimDecision, ClaimLabelsInput, ClaimLabelsOutcome, ClaimLane, ClaimRecordWriteInput, LaneStandIns, PersistentFlag, SetClaimLabelsInput } from "./claim-decision-and-label-writes.types.ts";
import { ensureLabelsExist } from "./claim-release-and-decline/label-creation.ts";
import { claimRecordComment } from "./claim-release-and-decline/release-record.ts";
import { fetchLabels } from "./claim-release-and-decline/row-read.ts";

/**
 * Posts the claim record: the branch and worktree, in a comment, because neither fits in a label.
 * A claim that names neither posts the nothing-claim, `Claimed-nothing:`: it still has a time and a claimant, and a claim that wrote no record was skipped by the stall check on every tick. A release is spelled "released by" with no field, and the two states must not share a spelling.
 * @param issueNumber the row
 * @param given the record's fields
 * @param given.session the session that claimed the row
 * @param given.branch the branch the claim was given
 * @param given.worktree the worktree the claim was given
 * @param given.scope the scope hash the claim read
 * @param repository the tracker the row lives in, the first one when absent
 */
export function postClaimRecord(issueNumber: number, { session, branch, worktree, scope }: ClaimRecordWriteInput, repository: string = REPO) {
  const body = claimRecordComment({ session, branch, worktree, scope: scope ?? undefined, nothing: branch || worktree ? undefined : NOTHING_REASON });
  rows().postRowComment({ repo: repository, row: issueNumber, body, run: claimGh });
}

/**
 * Posts the exception comment when an override actually fired. It is split out so that check does not add to the complexity of its caller.
 * @param issueNumber the row
 * @param blockedByNote the exception note, or `null` when no override fired
 * @param repository the tracker the row lives in, the first one when absent
 */
export function postBlockedByNoteIfAny(issueNumber: number, blockedByNote: string | null, repository: string = REPO) {
  if (blockedByNote) {
    rows().postRowComment({ repo: repository, row: issueNumber, body: blockedByNote, run: claimGh });
  }
}

/**
 * Writes the claim's labels, after a read taken here confirms no other session holds the row.
 * The write is one set replacement, not an add and then a removal, because a removal-last order left the row carrying `ready` beside `in-progress` for as long as the second call did not run.
 * A set also carries every other label the row holds, so a label added since the read would be erased, and that could erase another session's claim; the list is therefore computed from a read taken here, and a claim by anyone else in it is refused.
 * GitHub offers no compare-and-set on labels, so the window narrows and never closes; the `completeClaim` re-read still backs off a race that lands in it. The label must exist before it is named, which happens before the read.
 * `ready` is seen only here, so the marker `declineRow` restores it from is decided on the read the write is computed from.
 * No `branch:` or `worktree:` label is built any more, because GitHub caps a label name at 50 characters; the two facts go in a claim comment instead.
 * @param issueNumber the row
 * @param args the claim's inputs
 * @param args.mySession the session claiming the row
 * @param args.extraLabels the labels written alongside `in-progress` and the session label
 * @param args.landed the writes so far, appended as they succeed
 * @param args.labelBatch asks the label creates together
 * @param args.repo the tracker's repository the labels are made in and set on, the first's when absent
 * @returns a refusal means NOTHING was written
 */
export function applyClaimLabels(issueNumber: number, { mySession, extraLabels, landed, labelBatch, repo: repository = REPO }: ClaimLabelsInput): ClaimLabelsOutcome {
  const claimLabels = [CLAIM_LABEL, `${SESSION_PREFIX}${mySession}`, ...extraLabels];
  ensureLabelsExist([...claimLabels, DECLINED_FROM_READY_LABEL], { batch: labelBatch, repo: repository });
  const fresh = fetchLabels(issueNumber, { repo: repository });
  const decision = decideClaim(fresh.labels, mySession, standInFor(issueNumber, fresh));
  if (!decision.proceed) return { refusal: lateClaimRefusal(decision.reason) };
  setClaimLabels(issueNumber, { read: fresh.labels, claimLabels, landed, repo: repository });
  return { refusal: null };
}

function lateClaimRefusal(reason: string): string {
  return `${reason} -- as read immediately before the label write, which a claim that `
    + "landed since the first read would otherwise have been erased by. Nothing was written.";
}

function setClaimLabels(issueNumber: number, { read, claimLabels, landed, repo }: SetClaimLabelsInput) {
  const wasReady = read.includes(READY_LABEL);
  const labels = labelSetForClaim(read, wasReady ? [...claimLabels, DECLINED_FROM_READY_LABEL] : claimLabels);
  rows().setRowLabels({ repo, number: issueNumber, labels, run: claimGh });
  landed.push(`set the row's labels to ${labels.join(", ")} (\`${READY_LABEL}\` removed in the same write)`);
}

/**
 * Pure: given the labels read before this session's own claim attempt, should it proceed?
 * An unclaimed row is one a read has earned, never one a failed read defaulted to. A row already carrying this session's label is not a collision, since resuming your own claimed row must not read as someone else having it.
 * The reservation and lane checks come before the claimed check: a row can be `ready` and still reserved for one session, and an unclaimed row in somebody else's lane must not be takeable.
 * @param labelsBefore the labels read before the claim attempt
 * @param mySession the session asking
 * @param lane the row and the stand-ins that may pass its lane; absent for the merge guard's call, when no record is read
 * @param lane.row the row number
 * @param lane.standIns the stand-in records of spawns
 * @param lane.now the current time in milliseconds
 */
export function decideClaim(labelsBefore: string[], mySession: string, lane?: ClaimLane): ClaimDecision {
  const reserved = runnerReason(labelsBefore, mySession);
  if (reserved) return { proceed: false, reason: reserved };

  const laneRefusal = laneReason(labelsBefore, mySession, lane);
  if (laneRefusal) return { proceed: false, reason: laneRefusal };

  const status = claimStatus(labelsBefore);
  if (!status.claimed || status.sessions.includes(mySession)) return { proceed: true };
  const by = status.sessions.length > 0 ? status.sessions.join(", ") : "someone (no session label recorded yet)";
  return { proceed: false, reason: `issue is already claimed by ${by}` };
}

/**
 * The stand-in records handed to `decideClaim`, for an open row only: an unread state is not verified closed.
 * @param issueNumber the row
 * @param issue the row as read
 */
export function standInFor(issueNumber: number, issue: IssueClaim): LaneStandIns {
  return issue.state === "CLOSED" ? {} : { row: issueNumber, standIns: readStandIns() };
}

/**
 * The whole label list a claim leaves the row carrying, computed from the labels read immediately before the write: everything the row holds stays, `ready` and `backlog` go, since a claim leaves the row in exactly one state, and each of `add` joins unless the row has it.
 * Keeping what is there makes the dispatched-to-started resume safe as a set: the row already holds `in-progress`, its session and `was-ready`, so they are passed through rather than re-added.
 * @param labels the labels read before the write
 * @param add the labels the claim adds
 */
export function labelSetForClaim(labels: readonly string[], add: readonly string[]): string[] {
  const kept = labels.filter((label) => label !== READY_LABEL && label !== BACKLOG_LABEL);
  return [...kept, ...add.filter((label) => !kept.includes(label))];
}

/**
 * A persistent seat is a conversation, not an engineer, so it is refused every claim, resumed or new. The offer alone is not the limit: a seat told to claim by hand goes around any router, so the claim refuses it too.
 * @param mySession the session asking
 * @param given the session's roster flags
 * @param given.persistent whether the roster marks the session a persistent seat
 * @returns a refusal reason, or null if `mySession` may claim
 */
export function persistentReason(mySession: string, { persistent }: PersistentFlag): string | null {
  if (!persistent) return null;
  return `${mySession} is a PERSISTENT seat (\`"persistent": true\` in the roster's sessions.json, #3415): a standing conversation `
    + "that is never cleared and is never offered a row or a work order. It claims no row; ask `product-manager` to route the "
    + "work to an engineer.";
}
