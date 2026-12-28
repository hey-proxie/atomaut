/**
 * The one place the janitor deletes: a path is removed one entry at a time, under the run's budget, and each removal is written to the removal log before and after it.
 */
import { existsSync, lstatSync, readdirSync, renameSync, rmdirSync, unlinkSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { BOARD_SET_ASIDE_PREFIX } from "../lib/state-files/set-aside.ts";
import type { BeforeListing } from "../lib/state-files/set-aside.types.ts";
import { worktreeOwner } from "../worktree/worktree-owner-program.ts";
import type { claimRefusal, recordRemoval } from "../worktree/worktree-removal.ts";
import { nestedWorktrees, NO_OWNER, worktreeBranch } from "../worktree/worktree-removal.ts";
import { DOOMED_PREFIX, relativeUnder } from "./family-names.ts";
import type { Family, Pause, TreeRemover } from "./index.types.ts";
import { PAUSE_BETWEEN_REMOVALS_MS, RemovalBudget } from "./run-options.ts";
import type { ClaimCheck, PathTaker, RemovalCall, RemovalChild, RemovalOutcome, RemovalWalk, RemoveRecordedOptions, RemoveTreeRequest, RemovingLine } from "./tree-removal.types.ts";

/** What the removal log names as the asker. */
const CALLER = "prune-tmp.ts";



/**
 * #2782: the first refusal among the worktrees a path holds, by the ROW's claim. A path holding none has no claim to read.
 * @param path the path whose worktrees are read
 * @param claim the claim check, `claimRefusal` in the run
 * @param beforeListing run on each directory searched: for a set-aside tree, what opens one that cannot be listed, so that no worktree in it goes unread
 */
export function claimOnTrees(path: string, claim: typeof claimRefusal, beforeListing?: BeforeListing): ClaimCheck {
  for (const tree of nestedWorktrees(path, undefined, beforeListing)) {
    const refusal = claim({ path: tree, branch: worktreeBranch(tree) });
    if (refusal.refused) return refusal;
  }
  return { refused: false };
}

/**
 * #2782: {@link removePath} with its line -- `removing` BEFORE the delete, `removed` or `failed` after -- naming every worktree
 * inside the path and what its owner file read. A line that cannot be written is a removal that does not happen. A fixture is
 * RENAMED to `DOOMED_PREFIX` first (see there), and `path` in the answer is where the tree stands now.
 * A `partial` tree is not a log event, since it is still there and the next run writes its own `removing` line for it.
 * @param path the path to remove
 * @param temporaryRoot the temp root the path must be under
 * @param deps the removal, the log and the family this makes
 * @param deps.remove the call that removes the tree, the default unless given
 * @param deps.record the removal log's writer
 * @param deps.family the path's family, as `Family` names it
 */
export function removeRecorded(path: string, temporaryRoot: string, { remove, record, family }: RemoveRecordedOptions): RemovalOutcome {
  const trees = nestedWorktrees(path);
  const line = removingLine(path, trees);
  const logFailure = writeRemovingLine(record, line, trees);
  if (logFailure !== null) {
    return { failure: logFailure, finished: false, path };
  }
  const outcome = isRenamedFirst(path, family) ? removeDoomedContained(path, temporaryRoot, remove) : removeContained(path, temporaryRoot, remove);
  writeOutcomeLine(record, line, outcome);
  return outcome;
}

function removingLine(path: string, trees: string[]): RemovingLine {
  return { path, caller: CALLER, reason: "a classified leftover no live session claims",
    detail: trees.length > 0 ? `holds worktree(s): ${trees.join(", ")}` : undefined };
}

function writeRemovingLine(record: typeof recordRemoval, line: RemovingLine, trees: string[]): string | null {
  try {
    record({ ...line, event: "removing", owner: trees.map((tree) => `${tree}=${worktreeOwner(tree)}`).join(" ") || NO_OWNER });
    return null;
  } catch (error) {
    return `the removal log could not be written, so nothing was removed (#2782): ${(error as Error).message}`;
  }
}

function writeOutcomeLine(record: typeof recordRemoval, line: RemovingLine, outcome: RemovalOutcome): void {
  if (outcome.failure !== null || outcome.finished) {
    record({ ...line, event: outcome.failure === null ? "removed" : "failed", detail: outcome.failure ?? line.detail });
  }
}

/**
 * Whether a tree is marked with {@link DOOMED_PREFIX} before its removal: a fixture, and an aged DIRECTORY (a file goes in the one call, so there is no half-removed state to find).
 * @param path the tree
 * @param family the family the path is named as
 */
function isRenamedFirst(path: string, family: Family["family"]): boolean {
  return family === "fixture" || isAgedDirectory(path, family);
}

function isAgedDirectory(path: string, family: Family["family"]): boolean {
  return family === "aged" && isDirectoryOrFalse(path);
}

function isDirectoryOrFalse(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Removes one classified path, or names why it could not be. Re-checks containment at the point of the
 * DELETE rather than trusting that the walk produced it: this is the only line in the file that destroys
 * anything, and the check costs nothing beside it.
 *
 * EXPORTED FOR ITS OWN TEST, because it cannot be reached through `pruneTmp` -- `classifyEntry` already
 * refuses anything outside the root, so no walk can hand this function a path to refuse. A guard with no
 * reachable state is a guard nothing can prove bites: dropping it went UNNOTICED by the whole suite when
 * it was mutated away (2026-09-23, the one survivor of fifteen), and that is the fact that put this line
 * here rather than a belief that it is obviously correct.
 *
 * @param path the path to remove
 * @param temporaryRoot the temp root the path must be under
 * @param remove the call that removes the tree, the default unless given
 * @returns the failure, or `null` on success
 */
export function removePath(path: string, temporaryRoot: string, remove?: TreeRemover | undefined): string | null {
  return removeContained(path, temporaryRoot, remove).failure;
}

/**
 * {@link removePath}'s body, answering whether the tree is gone and where it now stands as well.
 * @param path the path to remove
 * @param temporaryRoot the temp root the path must be under
 * @param remove the call that removes the tree, if given
 */
function removeContained(path: string, temporaryRoot: string, remove: TreeRemover | undefined): RemovalOutcome {
  return removeTree({ path, tmpRoot: temporaryRoot, remove, takeTarget: () => path });
}

/**
 * {@link removeContained} for a fixture: the tree is renamed to `DOOMED_PREFIX` first, so a half-removed one is findable.
 * @param path the path to remove
 * @param temporaryRoot the temp root the path must be under
 * @param remove the call that removes the tree, if given
 */
function removeDoomedContained(path: string, temporaryRoot: string, remove: TreeRemover | undefined): RemovalOutcome {
  return removeTree({ path, tmpRoot: temporaryRoot, remove, takeTarget: () => markDoomed(path) });
}

/**
 * The body both removals share. `takeTarget` says where the tree is removed from, which is the path itself or the renamed one.
 * `remove` unlinks a symlink rather than following it: a worktree's `node_modules` is a symlink into the primary checkout, and a recursive delete that followed it would empty the primary.
 * @param request the removal
 * @param request.path the path to remove
 * @param request.tmpRoot the temp root the path must be under
 * @param request.remove the call that removes the tree, if given
 * @param request.takeTarget the path the tree is removed from
 */
function removeTree({ path, tmpRoot: temporaryRoot, remove, takeTarget }: RemoveTreeRequest): RemovalOutcome {
  if (relativeUnder(path, temporaryRoot) === null) {
    return { failure: `refused at the delete: ${path} is not under ${temporaryRoot}`, finished: false, path };
  }
  return deleteTarget(path, remove, takeTarget);
}

function deleteTarget(path: string, remove: TreeRemover | undefined, takeTarget: PathTaker): RemovalOutcome {
  let target = path;
  try {
    target = takeTarget();
    return deletedOutcome(target, remove);
  } catch (error) {
    if (isAlreadyFinished(path, target, error)) return { failure: null, finished: true, path: target };
    return { failure: (error as Error).message, finished: false, path: target };
  }
}

/** Whether the removal of `path`, taken from `target`, threw `error` only because the board's sweep, which was still removing the entry it set aside, finished it first. */
function isAlreadyFinished(path: string, target: string, error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT" && basename(path).startsWith(BOARD_SET_ASIDE_PREFIX) && !existsSync(target);
}

function deletedOutcome(target: string, remove: TreeRemover | undefined): RemovalOutcome {
  const isFinished = (remove ?? ((entry) => isRemovedFromLeaves(entry, new RemovalBudget(Infinity), () => {})))(target) !== false;
  return { failure: null, finished: isFinished, path: target };
}

/**
 * One atomic rename, which is what makes a half-removed tree findable.
 * @param path the tree to rename
 * @returns string where it now stands
 */
function markDoomed(path: string): string {
  const doomed = join(dirname(path), DOOMED_PREFIX + basename(path));
  renameSync(path, doomed);
  return doomed;
}

/**
 * Removes `path` from its leaves, ONE ENTRY PER CALL -- never a recursive delete of the whole tree, because the incident (#3846) was
 * a single `rmdir` over a very large tree that held a CPU for 26 s. Each removal takes one unit of `budget` and is followed by a pause;
 * when the budget is spent the walk stops at a leaf and answers `false`, and what is left is a smaller tree for the next run.
 * A symlink is unlinked and never walked, since `isDirectory` on a Dirent is false for one.
 *
 * @param path the tree or entry to remove
 * @param budget the removals left in the run
 * @param pause the pause after each removal
 * @returns whether the tree is gone
 */
export function isRemovedFromLeaves(path: string, budget: RemovalBudget, pause: Pause): boolean {
  return isRemovedByWalk(path, { budget, pause });
}

/**
 * {@link isRemovedFromLeaves}, under a walk that may also open each directory before it lists it.
 * @param path the tree or entry to remove
 * @param walk the budget, the pause and what runs before a directory is listed
 */
export function isRemovedByWalk(path: string, walk: RemovalWalk): boolean {
  if (!lstatSync(path).isDirectory()) return removeEntry(() => unlinkSync(path), walk);
  walk.beforeListing?.(path);
  const entries = readdirSync(path, { withFileTypes: true });
  for (const entry of entries) {
    const isDone = isChildRemoved({ child: join(path, entry.name), isDirectory: entry.isDirectory(), walk });
    if (!isDone) return false;
  }
  return removeEntry(() => rmdirSync(path), walk);
}

function isChildRemoved({ child, isDirectory, walk }: RemovalChild): boolean {
  return isDirectory ? isRemovedByWalk(child, walk) : removeEntry(() => unlinkSync(child), walk);
}

/**
 * One removal call, or `false` when the budget has none left.
 * @param call the removal to make
 * @param walk the budget it is taken from and the pause after it
 */
function removeEntry(call: RemovalCall, walk: RemovalWalk) {
  const { budget, pause } = walk;
  if (budget.isSpent()) return false;
  budget.spend();
  call();
  pause(PAUSE_BETWEEN_REMOVALS_MS);
  return true;
}
