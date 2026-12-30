/**
 * The comments a claim and a release leave on a row: the claim record and the blocked reason.
 */

import { CLAIM_RECORD_MARKER } from "../../../claims/claim-labels.ts";
import { CLAIM_RECORD_SCOPE } from "../../../claims/claim-scope.ts";
import { rows } from "../../../plugins/rows.ts";
import { REPO } from "../../../project/project-identity.ts";
import { CLAIM_RECORD_BRANCH, CLAIM_RECORD_NOTHING, CLAIM_RECORD_WORKTREE, claimGh } from "../../claim-runners-and-vocabulary.ts";
import type { OnRow, ReleaseInputs } from "./decline-labels.types.ts";
import type { ClaimRecordCommentInput, RecordedObjectsInput, ReleaseRecordInput } from "./release-record.types.ts";

export function recordReleaseOnRow(issueNumber: number, { mySession, recorded, blockedReason, landed }: ReleaseInputs, { isClosed, repo }: OnRow) {
  postReleaseRecord(issueNumber, { session: mySession, recorded }, repo);
  if (recorded.branch || recorded.worktree || recorded.nothing) landed.push("posted the release record");
  if (!blockedReason || isClosed) {
    return;
  }

  rows().postRowComment({ repo, row: issueNumber, body: `Declined by \`${mySession}\` and marked \`blocked\`: ${blockedReason}`, run: claimGh });
  landed.push("posted the blocked reason");
}

/**
 * Posts the release record, superseding whatever the last claim recorded. Nothing is posted when nothing was recorded: a row that named no branch or worktree has no record to supersede, and a marker comment on it would be noise.
 * A nothing-claim is a record too, and it is superseded like any other: left newest, a later claim that wrote nothing would inherit its time.
 * @param issueNumber the row being released
 * @param given the release's inputs
 * @param given.session the session releasing the row
 * @param given.recorded the branch, worktree or nothing the claim recorded
 * @param repository the tracker's repository, the first's when absent
 */
export function postReleaseRecord(issueNumber: number, { session, recorded }: ReleaseRecordInput, repository: string = REPO) {
  if (!recorded.branch && !recorded.worktree && !recorded.nothing) return;
  rows().postRowComment({ repo: repository, row: issueNumber, body: claimRecordComment({ session, released: true }), run: claimGh });
}

/**
 * The claim-record comment for a claim, or, with both fields absent, for a release.
 * The marker is an HTML comment, so it is invisible in the rendered thread while still being the thing `claimRecordFrom` matches; a prose heading would be matched by anyone quoting the comment.
 * A release writes the marker with no field lines, so "released" and "never recorded" stay distinguishable; without it `check` would keep naming a worktree this tool had removed.
 * `nothing` is the reason a claim names no git object: it is what makes that claim legible to the stall check, which cannot evaluate a claim that wrote none.
 * `scope` is the row's scope hash as the claim read it; a record without the line reads `scope: null`, as every record written before it does.
 * @param given the record's fields
 * @param given.session the session that claimed or released the row
 * @param given.branch the branch the claim records, when one is recorded
 * @param given.worktree the worktree the claim records, when one is recorded
 * @param given.nothing the reason the claim names no git object
 * @param given.scope the scope hash the claim read
 * @param given.released whether the record is a release
 */
export function claimRecordComment({ session, branch, worktree, nothing, scope, released = false }: ClaimRecordCommentInput): string {
  const what = released ? `released by \`${session}\`` : `claimed by \`${session}\``;
  const objects = released ? [] : recordedObjectLines({ branch, worktree, nothing });
  const lines = [...objects, ...(!released && scope ? [`${CLAIM_RECORD_SCOPE} ${scope}`] : [])];
  return [CLAIM_RECORD_MARKER, `**Claim record** -- ${what}.`, "", ...lines,
    ...(objects.length === 0 ? ["No branch or worktree is recorded for this row."] : []),
    "", "The branch and worktree live here rather than in a `branch:`/`worktree:` label because GitHub "
    + "caps a label name at 50 characters and an ordinary absolute path does not fit (#987).",
  ].join("\n");
}

function recordedObjectLines({ branch, worktree, nothing }: RecordedObjectsInput): string[] {
  return [
    ...(branch ? [`${CLAIM_RECORD_BRANCH} ${branch}`] : []),
    ...(worktree ? [`${CLAIM_RECORD_WORKTREE} ${worktree}`] : []),
    ...(nothing ? [`${CLAIM_RECORD_NOTHING} ${nothing}`] : []),
  ];
}
