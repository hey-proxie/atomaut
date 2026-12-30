/**
 * The label edit of a decline: what comes off, what goes on, and the re-read that shows it landed.
 */

import { CLAIM_LABEL, STARTED_LABEL, STATE_LABELS, stateLabelFindings } from "../../../claims/claim-labels.ts";
import { rows } from "../../../plugins/rows.ts";
import { REPO } from "../../../project/project-identity.ts";
import { BACKLOG_LABEL, BLOCKED_LABEL, SESSION_PREFIX } from "../../../project/project-vocabulary.ts";
import { DECLINED_FROM_READY_LABEL, READY_LABEL } from "../../../queue/ready-label-audit.ts";
import type { ClaimedObjects } from "../../claim-record-reading.types.ts";
import { ANSWER_LABEL_PREFIX, BRANCH_LABEL_PREFIX, claimGh,WORKTREE_LABEL_PREFIX } from "../../claim-runners-and-vocabulary.ts";
import type { AddLabels, AddLabelsInput, LabelEdit, LabelWrite, OnRow, ReleaseInputs, UnlandedEdit, WasReady } from "./decline-labels.types.ts";
import { ensureLabelsExist } from "./label-creation.ts";
import { fetchLabels } from "./row-read.ts";

export function shouldRelabelForDecline(issueNumber: number, { before, blockedReason, answer, status, mySession, landed }: ReleaseInputs, { isClosed, repo }: OnRow): boolean {
  const wasReady = before.labels.includes(DECLINED_FROM_READY_LABEL);
  const keepsState = before.labels.some((label) => label !== CLAIM_LABEL && STATE_LABELS.includes(label));
  const { restoreReady, addLabels } = declineAddLabels({ isClosed, wasReady, blockedReason, answer, keepsState });
  const removeLabels = declineRemoveLabels(status, mySession, { wasReady });
  writeDeclineLabels(issueNumber, { removeLabels, addLabels }, { landed, closed: isClosed, repo });
  return restoreReady;
}

/**
 * Pure: what a decline's label edit should add, and whether that amounts to a `ready` restore. `isClosed` wins over every other reason to add a label: a closed row has no lane to go back to.
 * `answer:` is not a state and clears by being removed, so a row answered with nothing else would be left in no state; `backlog` is the one state nobody has to remember to remove, and `ready` beside `answer:` would be offered.
 * The claim took `backlog` off a row, so a release with no other state puts it back, since a released row left with no state label trips `row-without-exactly-one-state`.
 * @param facts the row's state at the decline
 * @param facts.isClosed whether the row is closed
 * @param facts.wasReady whether the row was Ready before the claim
 * @param facts.blockedReason why the row is marked blocked, when it is
 * @param facts.answer the session that owes an answer, when there is one
 * @param facts.keepsState whether the claim kept a state label the decline does not remove
 */
export function declineAddLabels({ isClosed, wasReady, blockedReason, answer, keepsState = false }: AddLabelsInput): AddLabels {
  if (isClosed) return { restoreReady: false, addLabels: [] };
  if (answer) return { restoreReady: false, addLabels: [`${ANSWER_LABEL_PREFIX}${answer}`, ...(keepsState ? [] : [BACKLOG_LABEL])] };
  const restoreReady = wasReady && !blockedReason;
  if (blockedReason) return { restoreReady, addLabels: [BLOCKED_LABEL] };
  if (restoreReady) return { restoreReady, addLabels: [READY_LABEL] };
  return { restoreReady, addLabels: keepsState ? [] : [BACKLOG_LABEL] };
}

/**
 * Every label a decline removes. The branch and worktree labels come off too: a stale one would tell a future escalation that a free row is held.
 * @param status the branch and worktree the claim recorded
 * @param status.branch the branch the claim recorded, when one was
 * @param status.worktree the worktree the claim recorded, when one was
 * @param mySession the session releasing the row
 * @param given the decline's inputs
 * @param given.wasReady whether the row was Ready before the claim
 */
export function declineRemoveLabels(status: ClaimedObjects, mySession: string, { wasReady }: WasReady): string[] {
  return [CLAIM_LABEL, `${SESSION_PREFIX}${mySession}`, STARTED_LABEL,
    ...(status.branch ? [`${BRANCH_LABEL_PREFIX}${status.branch}`] : []),
    ...(status.worktree ? [`${WORKTREE_LABEL_PREFIX}${status.worktree}`] : []),
    ...(wasReady ? [DECLINED_FROM_READY_LABEL] : [])];
}

/**
 * Writes the decline's label edit, then reads the row back and refuses to report a decline that did not durably change it. Labels are created first, because `gh` refuses to add a label it has never created, and a `gh` exit code proves the command ran, never that its effect landed.
 * An open row must hold exactly one state label afterwards: `answer:` is not a state, so a row left with none would be absent from the Ready lane and every label-keyed count.
 * @param issueNumber the row's number
 * @param edit the labels the decline edit changes
 * @param edit.removeLabels the labels the decline edit takes off
 * @param edit.addLabels the labels the decline edit adds
 * @param given the write's inputs
 * @param given.landed the list the verified write is appended to
 * @param given.closed whether the row is closed; a closed row has no lane to be in
 * @param given.repo the tracker's repository, the first's when absent
 */
export function writeDeclineLabels(issueNumber: number, { removeLabels, addLabels }: LabelEdit, { landed, closed, repo: repository = REPO }: LabelWrite) {
  ensureLabelsExist(addLabels, { repo: repository });
  rows().editRowLabels({ repo: repository, number: issueNumber, remove: removeLabels, add: addLabels, run: claimGh });
  const after = fetchLabels(issueNumber, { repo: repository }).labels;
  refuseUnlandedEdit(issueNumber, { removeLabels, addLabels, after });
  if (!closed) refuseWrongStateCount(issueNumber, after);
  landed.push(`removed labels ${removeLabels.join(", ")}${addLabels.length > 0 ? `; added ${addLabels.join(", ")}` : ""} (verified by re-read)`);
}

function refuseUnlandedEdit(issueNumber: number, { removeLabels, addLabels, after }: UnlandedEdit) {
  const stillThere = removeLabels.filter((label) => after.includes(label));
  const stillMissing = addLabels.filter((label) => !after.includes(label));
  if (stillThere.length === 0 && stillMissing.length === 0) return;
  throw new Error(`row-claim: #${issueNumber}'s decline edit did NOT durably land -- re-reading the row, `
    + `it still carries ${stillThere.length > 0 ? stillThere.join(", ") : "(none)"} and is still missing `
    + `${stillMissing.length > 0 ? stillMissing.join(", ") : "(none)"}. Refusing to report DECLINED over a `
    + "write whose effect this call cannot confirm (#2746).");
}

function refuseWrongStateCount(issueNumber: number, after: string[]) {
  const stateless = stateLabelFindings([{ number: issueNumber, labels: after }]);
  if (stateless.length === 0) return;
  throw new Error(`row-claim: #${issueNumber}'s decline edit left an OPEN row with ${stateless[0].labels.length === 0 ? "NO state label" : `TWO state labels (${stateless[0].labels.join(", ")})`}`
    + ` (it carries: ${after.join(", ") || "(none)"}). A row is in exactly one of ${STATE_LABELS.join(", ")}; one in none is absent from the Ready lane, the claim pool `
    + "and every label-keyed count. Refusing to report DECLINED over it (#3942).");
}
