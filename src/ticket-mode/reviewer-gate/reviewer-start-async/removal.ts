// @ts-check
/** A review tree removed, with its line in the removal log and its private refs; and what a tree holds uncommitted. */

import { existsSync } from "node:fs";
import { access, rm } from "node:fs/promises";
import { join } from "node:path";

import { firstLine } from "../../../agents/herdr-agents.ts";
import { recordRemoval } from "../../../worktree/worktree-removal-log.ts";
import { reviewRefsOf,reviewRepositoryRootOf } from "../review-tree/review-checkout.ts";
import { REVIEW_CHECKOUT_ROOT, reviewCheckoutPath } from "../reviewer-environment.ts";
import type { CheckoutDependenciesAsync, GitAsync } from "../reviewer-start-async.types.ts";
import { removalLine, REVIEW_GIT, UNCOMMITTED_STATUS,uncommittedPathsIn } from "../reviewer-start-steps.ts";
import { defaultGitAsync } from "./real-programs.ts";
import type { CheckoutRemoval, LoggedRemoval, RemovalFailure,RemoveCheckoutRequest, TreeRemoval } from "./removal.types.ts";

/**
 * REMOVE `session`'s tree and its private refs, and answer `null` when nothing is left, or WHY it could not.
 * The counterpart of `prepareReviewCheckoutAsync`, called when the instance is ended (#2401, Done-when 7): a tree
 * that outlives its pull request is the leak #2163 measured. A tree that is already gone is done, not an error.
 * A keyed tree (#2969) is a worktree of its CLONE, so it is removed from there: the primary's `git worktree remove` would not know it.
 *
 * @param request the pull request, its session and the checkout's dependencies
 * @param request.pr the pull request's number
 * @param request.session the reviewer's session, which names its tree
 * @param request.key the key of the tree's private refs, empty when it has none
 * @param request.git runs git and answers its output; the real git by default
 * @param request.exists tells whether a path exists
 * @param request.root the folder the review checkouts are made in
 * @param request.repoRoot the clone the tree is removed from, when the caller names one
 * @param request.record writes a removal's line to the log
 */
export async function removeReviewCheckoutAsync({ pr, session, key = "", git = defaultGitAsync, exists = existsSync, root = REVIEW_CHECKOUT_ROOT, repoRoot: given, record = recordRemoval }:
  RemoveCheckoutRequest & CheckoutDependenciesAsync): Promise<string | null> {
  const path = reviewCheckoutPath(session, root);
  const where = given === undefined ? reviewRepositoryRootOf(session) : { repoRoot: given };
  if ("refusal" in where) return `could not remove ${path} (${where.refusal})`;
  const { repoRoot } = where;
  return removeOrReasonAsync({ pr, path, session, key, git, exists, repoRoot, record });
}

async function removeOrReasonAsync(request: TreeRemoval): Promise<string | null> {
  try {
    return await removeTreeAsync(request);
  } catch (error) {
    return `could not remove ${request.path} (${firstLine(error)})`;
  }
}

async function removeTreeAsync({ pr, path, session, key, git, exists, repoRoot, record }: TreeRemoval): Promise<string | null> {
  if (exists(path)) await removeLoggedCheckoutAsync({ path, session, git, repoRoot, record });
  if (exists(path)) return `${path} is still there after \`git worktree remove\``;
  for (const ref of reviewRefsOf(pr, key)) await git("git", ["-C", repoRoot, ...REVIEW_GIT.dropRef(ref)]);
  return null;
}

/**
 * #2827: the one `git worktree remove`, WITH its line -- `removing` BEFORE the delete, `removed` or `failed` after, in the log #2782 introduced -- so a later session can read who removed a tree.
 * A line that cannot be written is a removal that does not happen (it throws, and the caller reports it): a delete nobody can see is the defect.
 *
 * NO `claimRefusal`, on purpose: a review checkout lives under {@link REVIEW_CHECKOUT_ROOT} and is named for a `reviewer-<n>`
 * instance, which no row claims, so it is never a claimed row's tree and the row's `session:` label has nothing to say here.
 *
 * @param request the tree to remove and what removes it
 * @param request.path the tree to remove
 * @param request.session the reviewer's session, which the removal's line names
 * @param request.git runs git and answers its output
 * @param request.repoRoot the clone the tree is a worktree of
 * @param request.record writes a removal's line to the log
 */
async function removeLoggedCheckoutAsync({ path, session, git, repoRoot, record }: LoggedRemoval): Promise<void> {
  const line = removalLine(path, session);
  record({ ...line, event: "removing" });
  const failure = await removeCheckoutOrCauseAsync({ path, git, repoRoot });
  if (failure !== null) {
    record({ ...line, event: "failed", detail: firstLine(failure.cause) });
    throw failure.cause;
  }
  record({ ...line, event: "removed" });
}

async function removeCheckoutOrCauseAsync(removal: CheckoutRemoval): Promise<RemovalFailure | null> {
  try {
    await removeOrFinishAsync(removal);
    return null;
  } catch (error) {
    return { cause: error };
  }
}

/**
 * Has git remove the tree. When git refuses because an earlier removal was interrupted, deletes what that one left and has the clone forget the worktree.
 *
 * @param removal the tree to remove
 * @param removal.path the tree's folder
 * @param removal.git runs git and answers its output
 * @param removal.repoRoot the clone the tree is a worktree of
 */
async function removeOrFinishAsync({ path, git, repoRoot }: CheckoutRemoval): Promise<void> {
  try {
    await git("git", ["-C", repoRoot, ...REVIEW_GIT.remove(path)]);
  } catch (error) {
    if (!await isHalfRemovedAsync(path)) throw error;
    await finishRemovalAsync({ path, git, repoRoot });
  }
}

/**
 * Deletes the folder an interrupted removal left, and has the clone forget its worktree.
 *
 * @param removal the tree to finish removing
 * @param removal.path the tree's folder, which is deleted
 * @param removal.git runs git and answers its output
 * @param removal.repoRoot the clone the tree was a worktree of
 */
async function finishRemovalAsync({ path, git, repoRoot }: CheckoutRemoval): Promise<void> {
  await rm(path, { recursive: true, force: true });
  await git("git", ["-C", repoRoot, ...REVIEW_GIT.prune()]);
}

/**
 * Whether the folder at `path` is what an interrupted `git worktree remove` left: it is there, and its `.git` is not. A restart of the board ends the git it started, and git may have deleted `.git` by then:
 * git can no longer read the folder nor remove it, and what it held uncommitted was judged before that removal began.
 */
const isHalfRemovedAsync = async (path: string): Promise<boolean> => await isThereAsync(path) && !await isThereAsync(join(path, ".git"));

/** Whether `path` exists, asked without holding the board's thread. Only a path that is not there is answered as gone: a disk that cannot say is an error. */
async function isThereAsync(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/**
 * The paths a review checkout has uncommitted changes in, as `git status --porcelain` names them: the tree's own changes, and each untracked path it holds.
 * It rejects when git cannot read the tree, so a caller that removes a tree never removes one it could not inspect. What an interrupted removal left has none: they were judged when that removal began.
 *
 * @param path the tree whose uncommitted paths are listed
 * @param git runs git and answers its output; the real git by default
 */
export async function uncommittedPathsOfAsync(path: string, git: GitAsync = defaultGitAsync): Promise<string[]> {
  try {
    return uncommittedPathsIn(await git("git", ["-C", path, ...UNCOMMITTED_STATUS]));
  } catch (error) {
    if (await isHalfRemovedAsync(path)) return [];
    throw error;
  }
}
