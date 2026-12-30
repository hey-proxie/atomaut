/**
 * A claim that makes or adopts a worktree: the refusal before it, the tree, the claim, and what is taken back when the claim fails.
 * Imports are relative, never a package specifier: the claim is reachable from a pre-install entry.
 */

import { existsSync } from "node:fs";
import { resolve } from "node:path";

import type { AdoptedTree, AdoptedTreeClaim, KeptBranch, NewTreeClaim, WorktreeClaim, WorktreeClaimOptions, WorktreeClaimRun } from "../../row-claim.types.ts";
import { stampWorktree, worktreeOwner } from "../../worktree/worktree-owner-program.ts";
import { defaultExec, defaultRun,WORKTREE_CAP } from "../claim-runners-and-vocabulary.ts";
import type { ClaimOutcome } from "../claim-runners-and-vocabulary.types.ts";
import { installLockedDependencies, takenBack, undoCreatedWorktree } from "../worktree/claim-worktree-creation.ts";
import { branchTaking, worktreeTargetReason } from "../worktree/worktree-git-readings.ts";
import { liveWorktreeCount, worktreeCapReason } from "../worktree/worktree-git-readings/worktree-cap.ts";
import { declineRow, withLandedWrites } from "./claim-release-and-decline.ts";
import { claimRow } from "./label-claim.ts";

/**
 * Claims a row and creates its worktree: refuses if the path or branch exists, or if origin already holds a branch for this row; fetches; adds the worktree on a new branch from `origin/main`, or on the row's own existing branch when adopting it; stamps it; then claims.
 * A claim that is refused or loses its race removes what it created and keeps an adopted branch; a claim that would create a tree is refused at the worktree cap before any write.
 * `clone` is the checkout of the repository a row of another tracker's work is in, and every git call runs in it, since the working directory would otherwise decide which repository's `origin/main` the tree is made from.
 * For a claim given a tracker, a claim that throws after the tree was made is undone in the same call; the first tracker's claim leaves that for `decline`, as it always did.
 * The claim is given `ranIn`, not the `-C` wrapper, because it speaks `gh` alone and only the real run gets the real batch. The claim stands first, so an install that fails is a line in the report, never a reason to take the row back.
 * @param issueNumber the row
 * @param mySession the session claiming it
 * @param options the claim's options
 * @param options.branch the branch the worktree is created on
 * @param options.worktree the path of the worktree
 * @param options.adopt the session whose existing tree is claimed in place
 * @param options.run the function that runs commands
 * @param options.exists whether a path exists
 * @param options.owner the session that owns a worktree, when one is stamped
 * @param options.stamp stamps a worktree with its owning session
 * @param options.claim the claim to make once the tree exists
 * @param options.claimDeps the claim's own inputs
 * @param options.clone the checkout the row's git calls run in
 * @param options.release the decline that undoes a failed claim
 * @param options.exec runs `pnpm install` in the tree, which `run` cannot say since it names no directory
 */
export function claimWithWorktree(issueNumber: number, mySession: string, options: WorktreeClaimOptions): ClaimOutcome {
  const settings = withWorktreeDefaults(options);
  const { branch, worktree, adopt, clone, ranIn, exists, owner } = settings;
  const run = runInClone(ranIn, clone);
  const tree = clone === undefined ? worktree : resolve(clone, worktree);
  const refusal = worktreeTargetReason({ branch, worktree: tree, issueNumber, adopt, mySession }, { run, exists, owner });
  if (refusal) return { claimed: false, reason: refusal };
  if (adopt !== undefined) return adoptWorktree(issueNumber, mySession, { ...settings, worktree: tree, adopt });
  const live = liveWorktreeCount(run);
  if (live >= WORKTREE_CAP) return { claimed: false, reason: worktreeCapReason(live) };
  return createWorktreeAndClaim(issueNumber, mySession, { ...settings, worktree: tree, run });
}

function withWorktreeDefaults({ branch, worktree, adopt, run: ranIn = defaultRun, exists = existsSync,
  owner = worktreeOwner, stamp = stampWorktree, claim = claimRow, claimDeps: claimDependencies = {}, clone, release = declineRow, exec = defaultExec }: WorktreeClaimOptions) {
  return { branch, worktree, adopt, ranIn, exists, owner, stamp, claim, claimDeps: claimDependencies, clone, release, exec };
}

function runInClone(ranIn: typeof defaultRun, clone: string | undefined): typeof defaultRun {
  return clone === undefined ? ranIn : (command, arguments_) => ranIn(command, command === "git" ? ["-C", clone, ...arguments_] : arguments_);
}

function createWorktreeAndClaim(issueNumber: number, mySession: string, settings: WorktreeClaim & WorktreeClaimRun): ClaimOutcome {
  const landed: string[] = [];
  return withLandedWrites(issueNumber, landed, () => claimInNewTree(issueNumber, mySession, { ...settings, landed }));
}

function claimInNewTree(issueNumber: number, mySession: string, settings: NewTreeClaim): ClaimOutcome {
  const { branch, worktree, run, exists, stamp, exec, landed } = settings;
  const taken = addWorktree(issueNumber, settings);
  stamp(worktree, mySession);
  landed.push(`stamped ${worktree} as ${mySession}'s`);
  const shouldKeepBranch = taken.how === "adopted";
  const result = claimOrTakeBack(issueNumber, mySession, { ...settings, keepBranch: shouldKeepBranch });
  if (!result.claimed) return { claimed: false, reason: `${result.reason} -- and ${undoCreatedWorktree({ branch, worktree, keepBranch: shouldKeepBranch }, run)}` };
  const install = installLockedDependencies(worktree, { exec, exists });
  const made = taken.how === "replaced" ? { ...result, replacedTip: taken.tip } : result;
  return withInstallNote(made, install);
}

function withInstallNote<T extends ClaimOutcome>(made: T, install: string | null): T {
  return install === null ? made : { ...made, install };
}

function addWorktree(issueNumber: number, { branch, worktree, run, landed }: NewTreeClaim): ReturnType<typeof branchTaking> {
  run("git", ["fetch", "--quiet", "origin"]);
  const taken = branchTaking(branch, issueNumber, run);
  const isAdopted = taken.how === "adopted";
  run("git", isAdopted ? ["worktree", "add", worktree, branch] : ["worktree", "add", taken.how === "replaced" ? "-B" : "-b", branch, worktree, "origin/main"]);
  landed.push(isAdopted
    ? `created worktree ${worktree} on the row's own existing branch ${branch}, adopted with its commits`
    : `created worktree ${worktree} on ${taken.how === "replaced" ? "recreated" : "new"} branch ${branch} from origin/main`);
  return taken;
}

function claimOrTakeBack(issueNumber: number, mySession: string, { branch, worktree, ranIn, run, claim, claimDeps, release, landed, keepBranch }: NewTreeClaim & KeptBranch): ClaimOutcome {
  try {
    return claim(issueNumber, mySession, { run: ranIn, ...claimDeps, branch, worktree });
  } catch (error) {
    if (claimDeps.tracker === undefined) throw error;
    throw takenBack(error, { issueNumber, mySession, branch, worktree, run, tracker: claimDeps.tracker, release, landed, keepBranch });
  }
}

/**
 * Claims a tree that already holds work: it re-stamps the tree to the claimant and claims with the branch and worktree recorded, and creates nothing.
 * A claim that loses its race leaves the tree where it found it, re-stamped back to its previous owner, because the tree holds somebody's unpushed work and `undoCreatedWorktree` would destroy it. The adopted branch's own pull request is not a competitor for the row, even when it declares `Closes: none`.
 * @param issueNumber the row's number
 * @param mySession the session taking the tree
 * @param settings the adoption's inputs
 * @param settings.branch the branch the tree is on
 * @param settings.worktree the tree being adopted
 * @param settings.adopt the session that owned the tree
 * @param settings.ranIn the function that runs commands
 * @param settings.stamp stamps a worktree with its owning session
 * @param settings.claim the claim to make
 * @param settings.claimDeps the claim's own inputs
 */
function adoptWorktree(issueNumber: number, mySession: string, settings: WorktreeClaim & AdoptedTree): ClaimOutcome {
  const landed: string[] = [];
  return withLandedWrites(issueNumber, landed, () => claimAdoptedTree(issueNumber, mySession, { ...settings, landed }));
}

function claimAdoptedTree(issueNumber: number, mySession: string, { branch, worktree, adopt, ranIn, stamp, claim, claimDeps, landed }: AdoptedTreeClaim): ClaimOutcome {
  stamp(worktree, mySession);
  landed.push(`re-stamped ${worktree} from ${adopt} to ${mySession}`);
  const result = claim(issueNumber, mySession, { run: ranIn, ...claimDeps, branch, worktree, adoptedBranch: branch });
  if (result.claimed) return result;
  stamp(worktree, adopt);
  return { claimed: false, reason: `${result.reason} -- the adopted worktree ${worktree} was left in place, with its work, and re-stamped \`${adopt}\`` };
}
