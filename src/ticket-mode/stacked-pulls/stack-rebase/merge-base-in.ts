// @ts-check
/** The git work of a stacked run: the blocker's branch merged into the run's own and pushed plainly, aborted on a conflict and put back on a refused push. */

import type { Git } from "../../worktree-ready/index.types.ts";
import type { MergeResult } from "../stack-rebase.types.ts";
import type { MergeBaseInput, MergedInInput,PushedResultRequest, PushOrRefusalRequest } from "./merge-base-in.types.ts";

/**
 * The first line of an error, which is the one a board row can show. PURE.
 * @param error the thrown value
 */
export const firstLine = (error: unknown): string => String((error as Error)?.message ?? error).split("\n", 1)[0];

/**
 * Merge the blocker's branch, `base.branch` on the remote, into the run's branch, `own`, in `worktree`, and push the run's own branch to `own` plainly: no
 * lease and no force, so a branch the remote moved on is refused. A merge that conflicts is aborted and the branch is left as it was, its files named. A
 * refused push puts the branch back where it was before the merge. A merge with nothing to bring in pushes nothing.
 *
 * The pool does the merge, not the worker, since the worker is told not to rebase, merge the base in or force-push. The merge commits as the run's last committer, so no identity is invented and a machine with no git identity of its own can still merge. A conflict is the worker's to resolve in a conflict round, which is why a conflicting merge is aborted.
 * @param given the merge's inputs
 * @param given.git the git runner
 * @param given.worktree the run's worktree
 * @param given.own the run's own branch
 * @param given.base the blocker's branch and the stack's base commit
 */
export async function mergeBaseIn({ git, worktree, own, base }: MergeBaseInput): Promise<MergeResult> {
  const fetchError = await fetchFailure(git, worktree, base.branch);
  if (fetchError !== null) return { ok: false, reason: fetchError };
  const toText = await git(worktree, ["rev-parse", `origin/${base.branch}`]);
  const to = toText.trim();
  await catchUp(git, worktree, own);
  const beforeText = await git(worktree, ["rev-parse", "HEAD"]);
  const before = beforeText.trim();
  const unmerged = await mergeOrFailure(git, worktree, base.branch);
  if (unmerged !== null) return unmerged;
  return pushedResult({ git, worktree, own, base, to, before });
}

async function fetchFailure(git: Git, worktree: string, branch: string): Promise<string | null> {
  try {
    await git(worktree, ["fetch", "--quiet", "origin", branch]);
    return null;
  } catch (error) {
    return `could not fetch ${branch}: ${firstLine(error)}`;
  }
}

async function mergeOrFailure(git: Git, worktree: string, branch: string): Promise<MergeResult | null> {
  const log = await git(worktree, ["log", "-1", "--format=%cn%n%ce", "HEAD"]);
  const committer = log.split("\n");
  const identity = ["-c", `user.name=${committer[0]}`, "-c", `user.email=${committer[1]}`];
  try {
    await git(worktree, [...identity, "merge", "--no-edit", `origin/${branch}`]);
    return null;
  } catch (error) {
    return unmergedResult(git, worktree, error);
  }
}

async function unmergedResult(git: Git, worktree: string, error: unknown): Promise<MergeResult> {
  const listed = await conflictedFilesOrEmpty(git, worktree);
  const files = listed.trim().split("\n").filter((file) => file !== "");
  await abortMerge(git, worktree);
  return files.length > 0 ? { ok: false, reason: `conflicted in ${files.join(", ")}`, conflict: files } : { ok: false, reason: `could not be merged: ${firstLine(error)}` };
}

/**
 * The files a merge left unmerged in `worktree`, as git lists them, or nothing when git cannot say.
 * @param git the git runner
 * @param worktree the run's worktree
 */
async function conflictedFilesOrEmpty(git: Git, worktree: string): Promise<string> {
  try {
    return await git(worktree, ["diff", "--name-only", "--diff-filter=U"]);
  } catch {
    return "";
  }
}

/**
 * Abort the merge in `worktree`, if there is one to abort.
 * @param git the git runner
 * @param worktree the run's worktree
 */
async function abortMerge(git: Git, worktree: string): Promise<void> {
  try {
    await git(worktree, ["merge", "--abort"]);
  } catch {
    return;
  }
}

async function pushedResult(request: PushedResultRequest): Promise<MergeResult> {
  const { git, worktree, own, base, to, before } = request;
  const mergedText = await git(worktree, ["rev-parse", "HEAD"]);
  const merged = mergedText.trim();
  if (merged === before) return { ok: true, from: base.sha, to, moved: false };
  const refused = await pushOrRefusal({ git, worktree, own, before });
  if (refused !== null) return refused;
  return { ok: true, from: base.sha, to, moved: true, pushed: { from: before, to: merged } };
}

async function pushOrRefusal(request: PushOrRefusalRequest): Promise<MergeResult | null> {
  const { git, worktree, own, before } = request;
  try {
    await git(worktree, ["push", "origin", `HEAD:${own}`]);
    return null;
  } catch (error) {
    await resetQuietly(git, worktree, before);
    return { ok: false, reason: `was refused by the remote: ${firstLine(error)}` };
  }
}

/**
 * Put `worktree` back on `before`, if git can.
 * @param git the git runner
 * @param worktree the run's worktree
 * @param before the commit to reset to
 */
async function resetQuietly(git: Git, worktree: string, before: string): Promise<void> {
  try {
    await git(worktree, ["reset", "--hard", before]);
  } catch {
    return;
  }
}

/**
 * Brings the worktree up to the run's own branch on the remote, when the remote is ahead of it and holds every commit it has: a fast-forward, so nothing is lost. The branch moves without the worktree when anyone else pushes to it, and a merge made on the stale head would be refused by the remote on every sweep. A worktree with a commit the remote does not hold is left as it is, so the push is refused and that commit is never dropped. A fetch or fast-forward that fails leaves it as it is too.
 * @param git the git runner
 * @param worktree the run's worktree
 * @param own the run's own branch
 */
async function catchUp(git: Git, worktree: string, own: string): Promise<void> {
  try {
    await fastForwardOwn(git, worktree, own);
  } catch {
    // Not pushed yet, diverged, or unreadable: the merge goes on from the worktree's own head.
  }
}

async function fastForwardOwn(git: Git, worktree: string, own: string): Promise<void> {
  await git(worktree, ["fetch", "--quiet", "origin", own]);
  await git(worktree, ["merge-base", "--is-ancestor", "HEAD", "FETCH_HEAD"]);
  await git(worktree, ["merge", "--ff-only", "--quiet", "FETCH_HEAD"]);
}

/**
 * Whether `head` is already in the run's branch, as a worker's round merged it in by hand (`git merge-base --is-ancestor`). Nothing is fetched: a head that is
 * in the branch is in the clone, and the blocker's branch may be deleted by now. A git that cannot say says no, and the next sweep asks again.
 * @param given the git runner, the worktree and the head to look for
 * @param given.git the git runner
 * @param given.worktree the run's worktree
 * @param given.head the commit to look for in the run's branch
 */
export async function isMergedIn({ git, worktree, head }: MergedInInput): Promise<boolean> {
  try {
    await git(worktree, ["merge-base", "--is-ancestor", head, "HEAD"]);
    return true;
  } catch {
    return false;
  }
}
