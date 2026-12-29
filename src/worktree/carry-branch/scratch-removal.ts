/** The carry's throwaway worktree, removed with its line in the removal log. */
import type { CommandRun, ScratchRemoval, ScratchRemovalDependencies, ScratchRemovalLine } from "../carry-branch.types.ts";
import type { recordRemoval } from "../worktree-removal-log.ts";
import { errorMessage } from "./error-message.ts";

/**
 * Removes the carry's throwaway detached worktree, with its line in the removal log: `removing` before the delete, `removed` or `failed` after, so a later session can read who removed a tree.
 *
 * It is best-effort because it runs in `carryBranch`'s `finally`, where a throw would replace the carry's own result. A line that cannot be written leaves the tree in place, since a delete nobody can see is the defect the log exists to end.
 *
 * The scratch directory is a fresh temp dir of this call's own making, never a worktree a row's claim created, and nothing of value survives only in it, since a successful carry has already pushed everything that mattered.
 * @param directory the carry's throwaway detached worktree
 * @param repositoryRoot the repository the worktree is removed from
 * @param deps the object with `run`, `record`
 * @param deps.run the command runner, for the removal git call
 * @param deps.record the removal log's writer, `removing` before and `removed` or `failed` after
 */
export function removeCarryScratch(directory: string, repositoryRoot: string, { run, record }: ScratchRemovalDependencies) {
  const line: ScratchRemovalLine = { path: directory, caller: "carry-branch.ts carryBranch", reason: "the carry's throwaway detached worktree (#656)" };
  if (!didLogRemoving(line, directory, record)) return;
  logRemoved({ ...line, ...removeScratchTree(directory, repositoryRoot, run) }, directory, record);
}

function didLogRemoving(line: ScratchRemovalLine, directory: string, record: typeof recordRemoval): boolean {
  try {
    record({ ...line, event: "removing" });
    return true;
  } catch (error) {
    process.stderr.write(`carry-branch: the removal log could not be written, so ${directory} was left in place -- ${errorMessage(error)}\n`);
    return false;
  }
}

function removeScratchTree(directory: string, repositoryRoot: string, run: CommandRun): ScratchRemoval {
  try {
    run("git", ["worktree", "remove", "--force", directory], { cwd: repositoryRoot });
    return { event: "removed" };
  } catch (error) {
    return { event: "failed", detail: errorMessage(error) };
  }
}

function logRemoved(entry: ScratchRemovalLine & ScratchRemoval, directory: string, record: typeof recordRemoval): void {
  try {
    record(entry);
  } catch (error) {
    process.stderr.write(`carry-branch: could not record that ${directory} was ${entry.event} -- ${errorMessage(error)}\n`);
  }
}
