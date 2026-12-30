/**
 * Whether a claim may take the branch and worktree it names: how the branch is taken, and the refusal that names what stands in the way, before any write.
 * The readings it judges by are in `./worktree-git-readings/`.
 */

import { existsSync } from "node:fs";

import { worktreeOwner } from "../../worktree/worktree-owner-program.ts";
import { defaultRun } from "../claim-runners-and-vocabulary.ts";
import type { BranchTaking, ExistingTree, TakenLocalBranch, WorktreeTarget, WorktreeTargetReads } from "./worktree-git-readings.types.ts";
import { adoptionReason, ownTreeRemedy } from "./worktree-git-readings/adoption.ts";
import { branchOwnerText, isOwnRowBranch, localBranchRemedy } from "./worktree-git-readings/branch-owner.ts";
import { doesGitRefExist } from "./worktree-git-readings/git-refs.ts";
import { localBranchReading, localBranchTip } from "./worktree-git-readings/local-branch.ts";
import { rowBranchesOnOrigin,rowBranchRefusal } from "./worktree-git-readings/origin-branches.ts";

/**
 * How the claim takes its branch, asked again after the fetch because the fetch is what moves `origin/main`. `worktreeTargetReason` has already let the name through, and this says which of three ways it goes:
 *   - `new`: no such local branch, so `-b` makes it from `origin/main`;
 *   - `replaced`: a leftover that holds nothing (merged into `origin/main`, held by no tree), so `-B` recreates the name; the tip is returned, and it must be an ancestor of `origin/main`, or the recreate would be the loss the refusal exists to prevent;
 *   - `adopted`: this row's own unmerged work (see `isOwnRowBranch`), checked out as it is, its commits kept.
 * Anything else throws before any write: recreating or adopting a name nobody can account for is the loss the refusal exists to prevent.
 * @param branch the branch the claim names
 * @param issueNumber the row
 * @param run the function that runs commands
 */
export function branchTaking(branch: string, issueNumber: number, run: typeof defaultRun): BranchTaking {
  const tip = localBranchTip(branch, run);
  if (tip === null) return { how: "new" };
  const reading = localBranchReading(branch, run);
  if (reading.exists && reading.free) return { how: "replaced", tip };
  const isAdoptable = reading.exists && !reading.free && !reading.held && isOwnRowBranch(branch, issueNumber, run);
  if (isAdoptable) return { how: "adopted" };
  throw new Error(`row-claim: --branch=${branch} exists locally and is not free to recreate after the fetch: `
    + `${reading.exists ? reading.why : "it vanished"}. Nothing was written.`);
}

/**
 * The refusal, before any write, when the target path exists, or the target branch exists locally or on origin. Each of the three names its owner where one is recorded: the path's owner stamp and the branch's claim record.
 * The fourth check is asked of the row rather than of the name the claimer typed, and names no owner, so that it spends no GraphQL: an owner read here would spend the pool whose exhaustion is the case this guard exists for.
 * A row's own unmerged branch is adopted in place and returns before the origin checks would refuse it; a tree standing on the branch is still a refusal, since two trees would share one branch.
 * @param target the claim's target
 * @param target.branch the branch the claim names
 * @param target.worktree the path the claim names
 * @param target.issueNumber the row
 * @param target.adopt the session whose existing tree this claim takes in place, when one
 * @param target.mySession the claimant, so a refusal over its own tree can say which cleanliness reading failed
 * @param deps the reads it makes
 * @param deps.run the function that runs commands
 * @param deps.exists whether a path exists
 * @param deps.owner the session stamped on a worktree, when one is
 * @returns the refusal, or null to go ahead
 */
export function worktreeTargetReason({ branch, worktree, issueNumber, adopt, mySession }: WorktreeTarget, { run = defaultRun, exists = existsSync, owner = worktreeOwner }: WorktreeTargetReads = {}): string | null {
  if (adopt !== undefined) return adoptionReason({ branch, worktree, adopt }, { run, exists, owner });
  if (exists(worktree)) return existingTreeReason({ worktree, branch, who: owner(worktree), mySession }, run);
  const local = localBranchReading(branch, run);
  if (local.exists && !local.free) return takenLocalBranchReason({ branch, issueNumber, local }, run);
  return originBranchReason(branch, issueNumber, run);
}

function existingTreeReason(tree: ExistingTree, run: typeof defaultRun): string {
  const { worktree, who } = tree;
  return `--worktree=${worktree} ALREADY EXISTS, ${who ? `stamped by \`${who}\`` : "UNSTAMPED (nobody recorded an owner, which is not the same as free)"}. `
    + "Refusing before any write: a claim that went on would act inside a tree it did not create."
    + ownTreeRemedy(tree, run);
}

function takenLocalBranchReason({ branch, issueNumber, local }: TakenLocalBranch, run: typeof defaultRun): string | null {
  if (!local.held && isOwnRowBranch(branch, issueNumber, run)) return null;
  return `--branch=${branch} ALREADY EXISTS locally (${branchOwnerText(branch)}), ${local.why}. Refusing before any write.`
    + (local.held ? "" : localBranchRemedy(branch, issueNumber));
}

function originBranchReason(branch: string, issueNumber: number, run: typeof defaultRun): string | null {
  if (doesGitRefExist(["ls-remote", "--exit-code", "--heads", "origin", branch], { absentStatus: 2, what: `branch ${branch} on origin` }, run)) {
    return `--branch=${branch} ALREADY EXISTS on origin (${branchOwnerText(branch)}). Refusing before any write.`;
  }
  const rowBranches = rowBranchesOnOrigin(issueNumber, run);
  if (rowBranches.length > 0) return rowBranchRefusal(issueNumber, rowBranches);
  return null;
}
