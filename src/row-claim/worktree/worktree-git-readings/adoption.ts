/**
 * A claim that goes on inside a tree that already exists: the `--adopt` refusal, and the sentence about the claimant's own tree.
 */

import type { defaultRun } from "../../claim-runners-and-vocabulary.ts";
import type { AdoptionReads, AdoptionTarget, OwnTreeFacts, TreeOnBranch, WrongStamp } from "./adoption.types.ts";
import { headBranchOf } from "./git-refs.ts";
import { worktreeCleanliness } from "./tree-cleanliness.ts";

/**
 * The one case in which a claim may go on inside a tree it did not create: `--adopt=<session>` names the session that made it, which a stalled holder's kept worktree requires, since the next instance for the row starts in it.
 * The exception is narrow: the named session must be the one the stamp names, so a tree stamped by anybody else, or by nobody, is still refused; and the tree must already be on the branch the claim records, so it cannot be pointed at a different one.
 * @param given the claim's flags
 * @param given.branch the branch the claim names
 * @param given.worktree the tree the claim names
 * @param given.adopt the session whose tree is adopted
 * @param deps the reads it makes
 * @param deps.run the function that runs commands
 * @param deps.exists whether a path exists
 * @param deps.owner the session stamped on a worktree, when one is
 * @returns the refusal, or null to go ahead
 */
export function adoptionReason({ branch, worktree, adopt }: AdoptionTarget, { run, exists, owner }: AdoptionReads): string | null {
  if (!exists(worktree)) {
    return `--adopt=${adopt} names ${worktree}, which does not exist -- there is nothing to adopt. Refusing before any write.`;
  }
  const who = owner(worktree);
  if (who !== adopt) return wrongStampReason({ worktree, adopt, who });
  return wrongHeadReason({ worktree, branch }, run);
}

function wrongStampReason({ worktree, adopt, who }: WrongStamp): string {
  return `--worktree=${worktree} is ${who ? `stamped by \`${who}\`, not \`${adopt}\`` : "UNSTAMPED (nobody recorded an owner)"}. `
    + "Refusing before any write (#1432): only the tree of the session --adopt names may be claimed in place.";
}

function wrongHeadReason({ worktree, branch }: TreeOnBranch, run: typeof defaultRun): string | null {
  const head = headBranchOf(worktree, run);
  if (head === branch) return null;
  return `--worktree=${worktree} is on ${head === null ? "no branch (detached)" : `\`${head}\``}, not --branch=${branch}. `
    + "Refusing before any write: an adopted tree keeps the branch its work is on.";
}

/**
 * The sentence a refusal over the claimant's own tree ends with: which cleanliness reading failed, and the two exits. It is empty for anyone else's tree, since the reading is the claimant's to act on only where the tree is theirs.
 * @param given the tree and the claimant
 * @param given.worktree the tree
 * @param given.branch the branch the claim names
 * @param given.who the session stamped on the tree, when one is
 * @param given.mySession the claimant
 * @param run the function that runs commands
 */
export function ownTreeRemedy({ worktree, branch, who, mySession }: OwnTreeFacts, run: typeof defaultRun): string {
  if (!mySession || who !== mySession) return "";
  const reading = worktreeCleanliness({ worktree, branch }, { run });
  if (reading.clean) return " The tree is the claimant's own and reads clean, so it is adopted without a flag; this refusal is for another reason.";
  return ` It is YOUR OWN tree and is not adopted automatically, because ${reading.why}. Push or discard that work, or re-run with `
    + `--adopt=${mySession} to take the tree and its work in place.`;
}
