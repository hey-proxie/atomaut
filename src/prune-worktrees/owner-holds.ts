/**
 * The holds a stamped tree is kept by (#2020, #2149, #3850): whether its branch has delivered a commit of its own, whether it has a branch at all, and whether a closed row has released it.
 */
import type { WorktreeEntry } from "../lib/worktree-git.types.ts";
import { worktreeOwner } from "../worktree/worktree-owner.ts";
import { recentGitActivity } from "./git-activity.ts";
import { cliWorktreeGit } from "./worktree-git-cli.ts";
import type { WorktreeGit } from "./worktree-git.ts";
import { CLOSED_ROW_RELEASE_AGE_MS } from "./prune-limits.ts";
import type { PruneContext } from "./prune-types.ts";

/**
 * #3850: THE OWNER'S HOLD, UNLESS THE ROW HAS RELEASED IT. `heldByOwner` refuses a stamped tree whose branch has delivered nothing or
 * which is detached; this lifts that refusal only when BOTH the tree has been quiet for `CLOSED_ROW_RELEASE_AGE_MS` and every row it
 * names is CLOSED. The quiet is asked first because it is local and the row costs an API call; an unanswered quiet question keeps the
 * hold, as does an unreadable row. Dirty and unmerged trees never get here -- `classify` has already refused them.
 *
 * @param entry the tree being decided
 * @param ctx the run's context
 */
export function heldUnlessReleased(entry: WorktreeEntry, ctx: PruneContext): { refused: false; } | { refused: true; reason: string; } {
  const held = heldByOwner(entry.path, ctx.mainLine, { git: ctx.git });
  if (!held.refused) return held;
  const quiet = recentGitActivity(entry.path, { git: ctx.git, now: ctx.now, windowMs: CLOSED_ROW_RELEASE_AGE_MS });
  if (quiet !== false) return held;
  const row = ctx.rowsClosed(entry);
  return row.closed ? { refused: false } : { refused: true, reason: `${held.reason}. ${row.reason}` };
}

/**
 * #2020: whether `worktreePath` is a tree a session still holds -- see the block header above.
 *
 * A session stays idle between wakes for hours, which the ten-minute window cannot span, so a stamped tree is held by its delivery state rather than by the window.
 * A tree with no recorded owner is not held, because no stamp means nobody said it is theirs, and inventing one would name whoever ran the prune.
 * The detached check comes first because it does not depend on delivery: a standing tree stays held after its own work merges. An unanswered question also refuses.
 *
 * @param worktreePath the string
 * @param mainLine the Set or literal
 * @param [deps]
 * @param deps.git what git says
 * @param deps.owner the owner
 */
export function heldByOwner(worktreePath: string, mainLine: Set<string> | null, { git = cliWorktreeGit(worktreePath), owner = worktreeOwner }: { git?: WorktreeGit; owner?: typeof worktreeOwner; } = {}): { refused: false; } | { refused: true; reason: string; } {
  const who = owner(worktreePath);
  if (who === null) return { refused: false };
  const branched = git.hasBranch(worktreePath);
  if (branched !== true) return { refused: true, reason: detachedOrUnknownReason(worktreePath, who, branched) };
  const delivered = deliveredOwnCommit(worktreePath, mainLine, { git });
  if (delivered === true) return { refused: false };
  if (delivered === "unknown") return { refused: true, reason: unknownDeliveryReason(worktreePath, who) };
  return { refused: true, reason: deliveredHeadReason(worktreePath, who) };
}

/**
 * Whether this worktree's HEAD is a commit its own branch produced (one main reached by MERGING it),
 * rather than a commit that was already on main's line when the tree was made.
 *
 * @param worktreePath the string
 * @param mainLine the Set or literal
 * @param [deps]
 * @param deps.git what git says
 */
export function deliveredOwnCommit(worktreePath: string, mainLine: Set<string> | null, { git = cliWorktreeGit(worktreePath) }: { git?: WorktreeGit; } = {}): boolean | "unknown" {
  if (mainLine === null) return "unknown";
  const head = git.headSha(worktreePath);
  return head === "unknown" ? "unknown" : !mainLine.has(head);
}

function detachedOrUnknownReason(worktreePath: string, who: string, branched: false | "unknown"): string {
  return `${worktreePath} is stamped ${who} and ${branched === false
      ? "its HEAD is detached -- it has no branch of its own, so it is a STANDING checkout a session moves "
        + "between rows, and its work merging does not mean the session has finished with it (#2149)"
      : "whether it has a branch of its own could not be determined"}. Refusing to remove it`;
}

function unknownDeliveryReason(worktreePath: string, who: string): string {
  return `${worktreePath} is stamped ${who} and whether its branch has delivered a `
    + "commit of its own could not be determined -- refusing to remove a stamped tree on an unanswered "
    + "question, never guessing that it is finished";
}

function deliveredHeadReason(worktreePath: string, who: string): string {
  return `${worktreePath} is stamped ${who} and its HEAD is a commit on origin/main's own `
    + "first-parent line -- the branch has delivered no commit of its own, so this is a tree a session "
    + "CLAIMED and has not finished with, not one whose work has landed. Refusing to remove it";
}

