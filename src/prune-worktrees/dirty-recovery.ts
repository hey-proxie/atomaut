/**
 * Whether a dirty tree's work already lives in a ref, and whether the tree is otherwise free to go (#4620). The prune asks it of every dirty tree.
 */
import type { StatusEntry, WorktreeEntry } from "../lib/worktree-git.types.ts";
import { recentGitActivity } from "./git-activity.ts";
import { SALVAGE_REF_PREFIX } from "./salvage-pins.ts";
import { cliWorktreeGit } from "./worktree-git-cli.ts";
import type { WorktreeGit } from "./worktree-git.ts";
import type { Recovery, RecoveryVerdict, ReportedWorktree } from "./prune-types.ts";

/**
 * #4620: DOES A DIRTY TREE'S WORK LIVE IN A REF, AND IS THE TREE OTHERWISE FREE TO GO? Called only for a `classify` verdict of
 * `"dirty"` (a cherry-picked tree is a human's, and an inconclusive one is not guessed at). It asks, in this order, and a tree
 * that fails one is reported in the bucket the question names and never salvaged:
 *   1. ACTIVE: git activity inside the window -- asked HERE because `assessWorktree` only asks it of a merged, clean tree, and
 *      a tree with a tracked edit is the one a session is most likely standing in. A tree it cannot ask about is INCONCLUSIVE.
 *   2. untracked work (see `trackedStatus`): DIRTY, nothing written.
 *   3. HEAD read back: a named branch must resolve, as `refs/heads/<branch>`, to the SAME sha as HEAD -- the ref a surviving
 *      branch is. A branch whose ref is missing or elsewhere is DIRTY; so is a DETACHED tree with no tracked edit, whose commits
 *      no ref names (that population is not this row's: only edits are pinned there).
 * A detached tree WITH tracked edits is recoverable: `salvageTracked` pins its HEAD and the edits.
 *
 * A dirty tree is removable only once its work is a ref this tool can read back: deleting another session's uncommitted work stays refused, and `git worktree remove` never deletes a branch.
 *
 * @param entry the worktree to examine
 * @param deps git, the clock and the primary checkout
 * @param deps.git what git says
 * @param deps.now the time activity is measured back from
 * @param deps.ignoreAuthority the primary checkout whose ignore rules decide what is work
 */
export function recoveryFor(entry: WorktreeEntry, { git, now, ignoreAuthority }: { git: WorktreeGit; now: number; ignoreAuthority: string | null; }): RecoveryVerdict {
  const active = recentGitActivity(entry.path, { git, now });
  if (active === "unknown") return { into: "inconclusive" };
  if (active) return { into: "active" };
  const status = trackedStatus(entry.path, { git, ignoreAuthority });
  if (status === "unknown") return { into: "inconclusive" };
  if (status.untrackedWork) return { into: "dirty", reason: "it holds untracked files the primary checkout does not ignore, which no ref carries and `git worktree remove` refuses" };
  const head = commitOrEmpty(() => git.commitOfHead(entry.path));
  if (head === "") return { into: "dirty", reason: "its HEAD does not resolve to a commit, so there is nothing to read back" };
  return entry.branch === null ? detachedRecovery(head, status) : branchRecovery({ branch: entry.branch, head, status, git });
}

type TrackedStatus = Exclude<ReturnType<typeof trackedStatus>, "unknown">;

function detachedRecovery(head: string, status: TrackedStatus): RecoveryVerdict {
  if (status.tracked === 0) {
    return { into: "dirty", reason: `its HEAD is detached at ${head.slice(0, 12)} and no ref holds it, and it has no tracked edit to pin` };
  }
  return { into: "recoverable", recovery: { head, branch: null, salvage: true, ignorable: status.ignorable, intentToAdd: status.intentToAdd } };
}

function branchRecovery({ branch, head, status, git }: { branch: string; head: string; status: TrackedStatus; git: WorktreeGit; }): RecoveryVerdict {
  const named = commitOrEmpty(() => git.commitOfRef(`refs/heads/${branch}`));
  if (named === "" || named !== head) {
    return { into: "dirty", reason: `refs/heads/${branch} ${named === "" ? "does not resolve" : `reads ${named.slice(0, 12)}`}, not HEAD ${head.slice(0, 12)}, so no surviving ref holds its commits` };
  }
  return { into: "recoverable", recovery: { head, branch, salvage: status.tracked > 0, ignorable: status.ignorable, intentToAdd: status.intentToAdd } };
}

function commitOrEmpty(read: () => string): string {
  try {
    return read();
  } catch {
    return "";
  }
}

/**
 * #4620: THE TRACKED CHANGES IN A TREE, SEPARATED FROM ITS UNTRACKED PATHS. `cleanliness` answers one question (is it removable as
 * it stands); a salvage needs two: how many tracked entries there are, and whether any untracked path is WORK (not ignored by the
 * primary). Untracked work is never salvaged -- `stash create` does not carry it and `git worktree remove` refuses it -- so a tree
 * an hourly run does not leave one salvage ref per hour for a tree git will refuse.
 *
 * Intent-to-add paths are listed apart, because `git stash create` cannot pin them.
 *
 * @param worktreePath the string
 * @param [deps]
 * @param deps.git what git says
 * @param deps.ignoreAuthority the string or literal
 */
export function trackedStatus(worktreePath: string, { git = cliWorktreeGit(worktreePath), ignoreAuthority = null }: { git?: WorktreeGit; ignoreAuthority?: string | null; } = {}): { tracked: number; untrackedWork: boolean; ignorable: string[]; intentToAdd: string[]; } | "unknown" {
  const entries = git.statusOf(worktreePath);
  if (entries === "unknown") return "unknown";
  const untracked = pathsOf(entries.filter((entry) => entry.untracked));
  const intentToAdd = pathsOf(entries.filter((entry) => entry.intentToAdd));
  const ignorable = ignoredUntracked(untracked, { ignoreAuthority, git });
  if (ignorable === "unknown") return "unknown";
  return { tracked: entries.length - untracked.length, untrackedWork: ignorable.length < untracked.length, ignorable, intentToAdd };
}

const pathsOf = (entries: StatusEntry[]): string[] => entries.map((entry) => entry.path);

function ignoredUntracked(untracked: string[], { ignoreAuthority, git }: { ignoreAuthority: string | null; git: WorktreeGit; }): string[] | "unknown" {
  const ignorable: string[] = [];
  for (const path of untracked) {
    if (ignoredInto({ path, ignorable, ignoreAuthority, git }) === "unknown") return "unknown";
  }
  return ignorable;
}

function ignoredInto({ path, ignorable, ignoreAuthority, git }: { path: string; ignorable: string[]; ignoreAuthority: string | null; git: WorktreeGit; }): boolean | "unknown" {
  const ignored = ignoreAuthority === null ? false : git.isIgnoredBy(ignoreAuthority, path);
  if (ignored === true) ignorable.push(path);
  return ignored;
}

/**
 * #4620: the report's words for a tree removed by a ref -- `{}` for an ordinary removal -- so the work is findable from the line
 * that says its directory is gone. A dry run has made no ref, so it says one WOULD be.
 * @param recovery what the tree needed before removal, or null for an ordinary removal
 * @param salvaged the refs its tracked changes were pinned under, when they were
 */
export function recoveryNote(recovery: Recovery | null, salvaged: string[] | undefined): Pick<ReportedWorktree, "recovery" | "salvaged"> {
  if (recovery === null) return {};
  if (!recovery.salvage) return { recovery: `its commits stay on branch ${recovery.branch} at ${recovery.head.slice(0, 12)}` };
  if (salvaged === undefined) return { recovery: `tracked changes would first be pinned under ${SALVAGE_REF_PREFIX}` };
  return { recovery: `tracked changes salvaged to ${salvaged.join(", ")}`, salvaged };
}
