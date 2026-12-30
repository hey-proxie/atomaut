/**
 * Whether a worktree holds work that could be lost: uncommitted, untracked or unpushed.
 */

import { existsSync } from "node:fs";

import { OWNER_FILE } from "../../../worktree/worktree-owner-program.ts";
import { defaultRun } from "../../claim-runners-and-vocabulary.ts";
import { doesGitRefExist, exitStatusOf, headBranchOf } from "./git-refs.ts";
import type { Cleanliness, GitReader, TreeToJudge, UnpushedReads, WorktreeRunOptions, WorktreeStatus } from "./tree-cleanliness.types.ts";

/**
 * #665: Is `worktreePath` clean (no uncommitted changes)? `{ clean: false }` names every dirty path --
 * the issue's own stated acceptance: "A dirty worktree is refused by name, listing the files." A path
 * that no longer exists (already removed by hand, or never created) reads as CLEAN: nothing there can be
 * lost, and refusing to release a claim over a directory that is already gone would be the housekeeping
 * failure this row exists to fix, one layer over.
 * @param worktreePath the string
 * @param [deps]
 * @param deps.run the run
 * @returns
 */
export function worktreeStatus(worktreePath: string, { run = defaultRun }: WorktreeRunOptions = {}): WorktreeStatus {
  if (!existsSync(worktreePath)) return { clean: true };
  const out = run("git", ["-C", worktreePath, "status", "--porcelain"]);
  const files = out.split("\n").filter(Boolean);
  return files.length === 0 ? { clean: true } : { clean: false, files };
}

/**
 * Is this tree provably losing nothing if a claim goes on inside it? Four readings each name a way work could be lost: a tracked file modified or staged, an untracked file, HEAD ahead of `origin/main`, and the claim branch's tip not an ancestor of `origin/main`. The last differs from the third when HEAD is detached elsewhere while the branch holds commits, which a HEAD-only reading calls clean.
 * The first reading that fails is named. Gitignored files are not read, which is safe here only because an adoption deletes nothing; the owner stamp is not work, though a tree cut before it was gitignored would otherwise read dirty.
 * A reading git cannot answer is not clean: "could not ask" is never "clean".
 * @param given the tree and the branch it is judged on
 * @param given.worktree the tree
 * @param given.branch the claim branch, else the one checked out there
 * @param deps the reads it makes
 * @param deps.run the function that runs commands
 */
export function worktreeCleanliness({ worktree, branch }: TreeToJudge, { run = defaultRun }: WorktreeRunOptions = {}): Cleanliness {
  try {
    const why = uncleanReason({ worktree, branch }, run);
    return why === null ? { clean: true } : { clean: false, why };
  } catch (error) {
    return { clean: false, why: `git could not answer (${(error as Error).message.split("\n", 1)[0]}), and "could not ask" is not "clean"` };
  }
}

function uncleanReason({ worktree, branch }: TreeToJudge, run: typeof defaultRun): string | null {
  const git: GitReader = (...arguments_) => String(run("git", ["-C", worktree, ...arguments_]));
  return uncommittedReason(git("status", "--porcelain")) ?? unpushedReason({ worktree, branch }, { git, run });
}

function uncommittedReason(status: string): string | null {
  const lines = status.split("\n").filter(Boolean);
  const untracked = lines.filter((line) => line.startsWith("??") && line !== `?? ${OWNER_FILE}`);
  const tracked = lines.filter((line) => !line.startsWith("??"));
  if (tracked.length > 0) return `it has uncommitted changes to tracked files (${tracked.slice(0, 5).join("; ")})`;
  if (untracked.length > 0) return `it has untracked files (${untracked.slice(0, 5).join("; ")})`;
  return null;
}

function unpushedReason({ worktree, branch }: TreeToJudge, { git, run }: UnpushedReads): string | null {
  const ahead = Number(git("rev-list", "--count", "origin/main..HEAD").trim());
  if (ahead > 0) return `HEAD is ${ahead} commit(s) ahead of origin/main`;
  const tip = branch ?? headBranchOf(worktree, run);
  if (tip !== null && isBranchTipUnpushed(worktree, tip, run)) {
    return `branch \`${tip}\`'s tip is not an ancestor of origin/main (unpushed commits)`;
  }
  return null;
}

/**
 * True when the local branch exists and its tip is not an ancestor of `origin/main`. A branch that does not exist has no tip to lose, since exit 1 of both reads is "no"; any other failure throws, because "could not ask" is not "absent".
 * @param worktree the worktree the branch is read in
 * @param branch the local branch
 * @param run the function that runs commands
 */
export function isBranchTipUnpushed(worktree: string, branch: string, run: typeof defaultRun): boolean {
  const ref = `refs/heads/${branch}`;
  if (!doesGitRefExist(["-C", worktree, "rev-parse", "--verify", "--quiet", ref], { absentStatus: 1, what: `branch ${branch} in ${worktree}` }, run)) return false;
  return !isAncestorOfMain(worktree, ref, run);
}

function isAncestorOfMain(worktree: string, ref: string, run: typeof defaultRun): boolean {
  try {
    run("git", ["-C", worktree, "merge-base", "--is-ancestor", ref, "origin/main"]);
    return true;
  } catch (error) {
    if (exitStatusOf(error) === 1) return false;
    throw error;
  }
}
