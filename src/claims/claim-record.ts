/**
 * This file must not import the stall clock: its imports reach `arm-pr.ts`, which asks `closes-mismatch-check.ts` for a claim, so that import would be a cycle.
 * `claim-stall.ts` re-exports every name here, so renaming one breaks its importers.
 */
import { CLAIM_RECORD_MARKER } from "./claim-labels.ts";
import type { ClaimRecord, RowComment } from "./claim-record.types.ts";

const CLAIMED_BRANCH = /^Claimed-branch:\s*(.+)$/m;
const CLAIMED_WORKTREE = /^Claimed-worktree:\s*(.+)$/m;
const CLAIMED_NOTHING = /^Claimed-nothing:\s*(.+)$/m;
const CLAIMED_BY = /-- claimed by `/;

/**
 * The newest claim record on a row, or `null` when none is a CLAIM: no record at all (a dispatch, or a claim that named
 * neither a branch nor a worktree), or the newest one is a RELEASE. `row-claim.ts` owns the format
 * (`claimRecordComment`) and is unimportable from a tick, so this reads it by the same marker and the same three field
 * names, and the test round-trips the real writer through it. A `Claimed-nothing:` record (#3407) IS a claim, with a null
 * branch and worktree; a release has no field and is "released by", so the two never share a spelling.
 *
 * `at` is the record's own time and `author` its account -- which is how "a row comment BY THAT SESSION" is answered
 * without a session-to-account table: the claim was made under the account the claimant runs as.
 *
 * @param comments oldest first, the order `gh issue list --json comments` returns
 */
export function claimRecordOf(comments: RowComment[]): ClaimRecord | null {
  const newest = comments.findLast((c) => String(c.body ?? "").includes(CLAIM_RECORD_MARKER));
  if (newest === undefined || !CLAIMED_BY.test(String(newest.body))) return null;
  const body = String(newest.body);
  const at = Date.parse(String(newest.createdAt ?? ""));
  if (Number.isNaN(at)) return null;
  return { at, author: newest.author?.login ?? null,
    branch: CLAIMED_BRANCH.exec(body)?.[1].trim() ?? null, worktree: CLAIMED_WORKTREE.exec(body)?.[1].trim() ?? null,
    nothing: CLAIMED_NOTHING.test(body) };
}
