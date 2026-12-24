/**
 * Removes one worktree the prune has decided to take: clears the ignored paths git would refuse, deletes the tree, and writes its removal-log lines before and after (#2782).
 */
import { claimRefusal, recordRemoval } from "../worktree/worktree-removal.ts";
import { defaultRun } from "../lib/worktree-git.ts";
import { discardPinnedEdits, salvageTracked } from "./salvage-pins.ts";
import type { Recovery, ReportedWorktree } from "./prune-types.ts";
import type { RemovalRecord } from "../worktree/worktree-removal-log.ts";

/** What the removal log names as the asker: this file's own CLI, run hourly by `a11ign-worktree-prune.service`. */
const CALLER = "prune-worktrees.ts";

/**
 * #2782: THE ROW'S CLAIM, LAST OF THE REFUSALS BECAUSE IT IS THE ONLY ONE THAT COSTS AN API CALL and is asked only of a tree every
 * other check has passed; then the removal itself, with its log line. `.a11y-owner` (read by `heldByOwner`) is the COPY of the claim
 * that a claim's re-creation can lose; the `session:` label on the row is the fact itself.
 *
 * A dry run skips only the removal, so its listing comes from the same predicate as a real run. A merged, clean tree can still be somebody's working directory, which no branch check can see, so the row's claim is asked first. Ignored paths are cleared before removal or git refuses it, and a tree that cannot be cleared is dirty.
 *
 * @param reported the worktree being removed, as the report listed it
 * @param ignorable the untracked paths `cleanliness` established today's `main` ignores
 * @param deps `claim` and `record` default to the real ones
 * @param deps.claim `claim` and `record` default to the real ones
 * @param deps.dryRun the boolean
 * @param deps.run the run
 * @param deps.record `claim` and `record` default to the real ones
 * @param deps.remove the function
 * @param deps.recovery the Recovery or literal
 * @param deps.repoRoot the string
 * @param deps.now the number
 * @returns (#4620: with `recovery`, a refusal says why)
 */
export function claimThenRemove(reported: ReportedWorktree, ignorable: string[], { claim = claimRefusal, dryRun, run, remove, record = recordRemoval, recovery = null, repoRoot = "", now = 0 }: RemovalDeps): { into: "removed"; salvaged?: string[]; } | { into: "dirty"; reason?: string; } | { into: "held"; reason: string; } {
  const claimed = claim(reported);
  if (claimed.refused) return { into: "held", reason: claimed.reason };
  if (dryRun) return { into: "removed" };
  if (recovery !== null) return removeByRecovery({ reported, ignorable, recovery }, { run, remove, record, repoRoot, now });
  const removal = removeAndRecord(reported, ignorable, { run, remove, record });
  if (removal.done) return { into: "removed" };
  return removal.logged ? { into: "dirty" } : { into: "held", reason: "the removal log could not be written -- a delete nobody can see is refused (#2782)" };
}

/**
 * #2782: THE REMOVAL, WITH ITS LINE. One `removing` line BEFORE the delete and one `removed` or `failed` after it, so the
 * log names a tree whose removal was begun and never finished, and so a crash mid-delete is still a line. A log that cannot be
 * written REFUSES the removal (`logged: false`): a delete nobody can see is the defect this row exists to end.
 *
 * @param reported the worktree being removed, as the report listed it
 * @param ignorable the untracked paths `cleanliness` established today's `main` ignores
 * @param deps `reason` is the log's: "merged, clean ..." unless #4620 removed the tree by a ref
 * @param deps.run the run
 * @param deps.remove the function
 * @param deps.record the record
 * @param deps.reason `reason` is the log's: "merged, clean ..." unless #4620 removed the tree by a ref
 */
function removeAndRecord(reported: ReportedWorktree, ignorable: string[], { run, remove, record, reason = "merged, clean, inactive and not held" }: RemovalSeams & { reason?: string; }): { done: true; } | { done: false; logged: boolean; } {
  const line: RemovalLine = { path: reported.path, branch: reported.branch, caller: CALLER, reason };
  if (!logRemoving(line, record)) return { done: false, logged: false };
  return removeLogged(reported, ignorable, { line, run, remove, record });
}

/**
 * #4620: THE REMOVAL OF A DIRTY TREE, AFTER ITS WORK IS A REF. The salvage comes AFTER the row's claim (a tree the claim refuses is
 * never salvaged, so no ref is left for a tree that stays) and BEFORE the log line, so the line names the refs; the pinned edits are
 * then discarded (`discardPinnedEdits`) so git's own guard, which refuses a modified tree, is satisfied without `--force`. A removal git
 * refuses (a lock, a submodule, an edit that arrived since the salvage) buckets the tree as DIRTY with git's own words: it never
 * ends the run, which would put the same tree at the front of every hour's walk and starve the ones behind it.
 *
 * The discard runs inside the logged removal, so the destructive step is a line in the log.
 *
 * @param request the worktree being removed, its ignorable paths, and what the dirty tree needs before removal
 * @param request.reported the worktree being removed, as the report listed it
 * @param request.ignorable the untracked paths `cleanliness` established today's `main` ignores
 * @param request.recovery what the dirty tree needs before removal, from the recovery read
 * @param deps the git runner, the removal, the record and the repository
 * @param deps.run the git runner
 * @param deps.remove the function that removes the tree
 * @param deps.record the removal log
 * @param deps.repoRoot the repository the refs are written in
 * @param deps.now the time the refs are named with, in milliseconds
 */
function removeByRecovery(request: RecoveryRequest, deps: RemovalSeams & { repoRoot: string; now: number; }): RemovalOutcome {
  const pinned = pinBeforeRemoval(request.reported.path, request.recovery, deps);
  return "reason" in pinned ? { into: "dirty", reason: pinned.reason } : removePinned(request, pinned, deps);
}

type RemovalSeams = { run: typeof defaultRun; remove: (path: string, deps: { run: typeof defaultRun; }) => void; record: typeof recordRemoval; };

type RemovalLine = Pick<RemovalRecord, "path" | "branch" | "caller" | "reason">;

type RemovalDeps = Omit<RemovalSeams, "record"> & { record?: typeof recordRemoval; claim?: typeof claimRefusal; dryRun: boolean; recovery?: Recovery | null; repoRoot?: string; now?: number; };

type RemovalOutcome = { into: "removed"; salvaged?: string[]; } | { into: "dirty"; reason: string; } | { into: "held"; reason: string; };

function logRemoving(line: RemovalLine, record: typeof recordRemoval): boolean {
  try {
    record({ ...line, event: "removing" });
    return true;
  } catch {
    return false;
  }
}

function removeLogged(reported: ReportedWorktree, ignorable: string[], { line, run, remove, record }: RemovalSeams & { line: RemovalLine; }): { done: true; } | { done: false; logged: boolean; } {
  try {
    return removeThenLog(reported, ignorable, { line, run, remove, record });
  } catch (cause) {
    record({ ...line, event: "failed", detail: (cause as Error).message });
    throw cause;
  }
}

function removeThenLog(reported: ReportedWorktree, ignorable: string[], { line, run, remove, record }: RemovalSeams & { line: RemovalLine; }): { done: true; } | { done: false; logged: boolean; } {
  const cleared = removeWorktree(reported.path, ignorable, { run, remove });
  record({ ...line, event: cleared ? "removed" : "refused", detail: cleared ? undefined : "could not clear the ignored entries" });
  return cleared ? { done: true } : { done: false, logged: true };
}

/**
 * Clear first, then remove -- and report a tree whose ignorable paths could not be cleared as NOT removed,
 * so the caller buckets it exactly where the stale rule used to put it. A tree that cannot be made
 * removable is refused; it is never forced.
 *
 * @param worktreePath the tree to remove
 * @param ignorable the untracked paths to clear first
 * @param deps the git runner and the removal
 * @param deps.run the git runner
 * @param deps.remove the function that removes the tree
 *
 * The removal never passes --force, because git's own refusal of a modified tree is a guard of its own and catches a tree this file misclassified.
 */
function removeWorktree(worktreePath: string, ignorable: string[], { run, remove }: { run: typeof defaultRun; remove: (path: string, deps: { run: typeof defaultRun; }) => void; }): boolean {
  if (!clearIgnorable(worktreePath, ignorable, { run })) return false;
  remove(worktreePath, { run });
  return true;
}

/**
 * #2012: remove the untracked paths `cleanliness` established today's `main` ignores, so `git worktree
 * remove` -- which runs its own `git status` in the tree -- does not refuse the very tree this run just
 * decided to take. `false` when git could not clear them, which the caller buckets as DIRTY: a tree that
 * cannot be made removable is refused, never forced.
 *
 * ONE PATHSPEC PER PATH, and `-x` because these paths are ignored by the authority but not necessarily by
 * the tree -- `git clean` reads the tree's own rules, which are the stale ones. The pathspec is what keeps
 * this honest: nothing outside the list `cleanliness` returned can be reached.
 *
 * VERIFIED, because the alternative would be catastrophic here: a worktree's `node_modules` is a SYMLINK
 * into the primary's, and `git clean` removes the LINK and not its target (reproduced with content behind
 * the link, 2026-09-23). A recursive delete that followed the link would empty the primary's
 * `node_modules` on the hourly timer.
 *
 * @param worktreePath the tree whose ignored paths are cleared
 * @param ignorable the untracked paths the primary checkout ignores
 * @param deps the git runner
 * @param deps.run the git runner
 *
 * @returns whether the tree is now clear of them
 */
function clearIgnorable(worktreePath: string, ignorable: string[], { run }: { run: typeof defaultRun; }): boolean {
  return ignorable.length === 0 || cleanPaths(worktreePath, ignorable, { run });
}

function cleanPaths(worktreePath: string, ignorable: string[], { run }: { run: typeof defaultRun; }): boolean {
  try {
    run("git", ["clean", "-fdx", "--", ...ignorable], { cwd: worktreePath });
    return true;
  } catch {
    return false;
  }
}

type RecoveryRequest = { reported: ReportedWorktree; ignorable: string[]; recovery: Recovery; };

type PinnedEdits = { salvaged: string[] | undefined; edits: string | null; };

function pinBeforeRemoval(path: string, recovery: Recovery, { run, now, repoRoot }: { run: typeof defaultRun; now: number; repoRoot: string; }): { reason: string; } | PinnedEdits {
  if (!recovery.salvage) return { salvaged: undefined, edits: null };
  const made = salvageTracked(path, repoRoot, { recovery, run, now });
  if ("reason" in made) return { reason: made.reason };
  return { salvaged: made.refs, edits: made.edits };
}

function removePinned({ reported, ignorable, recovery }: RecoveryRequest, pinned: PinnedEdits, seams: RemovalSeams): RemovalOutcome {
  const reason = removalReasonOf(pinned.salvaged, recovery);
  try {
    return removeDiscardingEdits({ reported, ignorable, salvaged: pinned.salvaged, edits: pinned.edits, reason }, seams);
  } catch (cause) {
    const refs = pinned.salvaged !== undefined ? `; its work stays at ${pinned.salvaged.join(", ")}` : "";
    return { into: "dirty", reason: `git refused the removal (${(cause as Error).message.split("\n")[0]})${refs}` };
  }
}

function removalReasonOf(salvaged: string[] | undefined, recovery: Recovery): string {
  return salvaged !== undefined
    ? `dirty tree removed once its tracked changes were pinned under ${salvaged.join(", ")} (#4620)`
    : `dirty tree removed once its commits read back as refs/heads/${recovery.branch} at ${recovery.head} (#4620)`;
}

function removeDiscardingEdits(request: { reported: ReportedWorktree; ignorable: string[]; salvaged: string[] | undefined; edits: string | null; reason: string; }, seams: RemovalSeams): RemovalOutcome {
  const removal = removeAndRecord(request.reported, request.ignorable, { run: seams.run, remove: discardingEdits(request.edits, seams), record: seams.record, reason: request.reason });
  if (removal.done) return { into: "removed", salvaged: request.salvaged };
  return removal.logged ? { into: "dirty", reason: "the ignored entries could not be cleared" }
    : { into: "held", reason: "the removal log could not be written -- a delete nobody can see is refused (#2782)" };
}

function discardingEdits(edits: string | null, { run, remove }: RemovalSeams): RemovalSeams["remove"] {
  return (path, deps) => {
    if (edits !== null) discardPinnedEdits(path, edits, run);
    remove(path, deps);
  };
}
