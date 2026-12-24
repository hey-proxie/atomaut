/**
 * The worktree-removal log (#2782): one JSON line per removal of a worktree, in the state directory's `worktree-removals`.
 *
 * MOVED OUT OF `worktree-removal.ts` (HEY-154): the reviewer gate records the removal of a review checkout, and the rest of that file reads row claims through `rows`, which is row mode's (ADR 0019). A
 * module that imports only this one writes the log without loading row mode. `worktree-removal.ts` re-exports it for the removers (`row-claim.ts`, `prune-worktrees.ts`, `prune-tmp.ts`).
 *
 * @module
 */
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { stateEntryPath } from "../host/host-config.ts";
import { worktreeOwner } from "./worktree-owner-file.ts";

/** Overrides the log's path: a test must not write the host's real record. */
export const REMOVAL_LOG_ENV = "A11Y_WORKTREE_REMOVAL_LOG";

export type RemovalRecord = { path: string, caller: string, reason: string, event: "removing" | "removed" | "refused" | "failed", branch?: string | null, owner?: string | null, detail?: string };

/**
 * APPEND one line saying who asked for a removal, and what the tree's own owner file read at that moment.
 * THROWS when the line cannot be written: the caller refuses the removal, because a delete nobody can see in
 * the log is the defect this file exists to end, and a disk that cannot take a line is not a moment to delete.
 *
 * `record` is the line to write. `env` says where the log is, `now` stamps it, `append` writes it and `owner` reads the tree's owner file when `record` carries none.
 */
export function recordRemoval(record: RemovalRecord, { env = process.env, now = () => new Date(), append = appendFileSync, owner = worktreeOwner }: { env?: NodeJS.ProcessEnv; now?: () => Date; append?: typeof appendFileSync; owner?: typeof worktreeOwner; } = {}) {
  const file = removalLogPath(env);
  mkdirSync(dirname(file), { recursive: true });
  const line = { at: now().toISOString(), pid: process.pid, ...record,
    owner: record.owner !== undefined ? record.owner : safeOwner(record.path, owner) };
  append(file, `${JSON.stringify(line)}\n`);
}

/** The log's path: `env`'s override, else the default home. */
export function removalLogPath(env: NodeJS.ProcessEnv = process.env): string {
  return env[REMOVAL_LOG_ENV] ?? defaultRemovalLog();
}

/**
 * The log's default home, beside the other host state (`claim-stalls.json`, `kept-claims.json`, `salvage/`). Resolved when asked, so that a
 * declaration `stateEntryPath` refuses stops the call and not the import.
 */
export function defaultRemovalLog(): string {
  return stateEntryPath("worktree-removals");
}

/**
 * The owner file's content, or `null` when it is gone. A failed read must not stop the LOG: the line is most
 * valuable exactly when the tree is already in an odd state. `owner` reads the owner file of the tree at `path`.
 */
function safeOwner(path: string, owner: typeof worktreeOwner): string | null {
  try {
    return owner(path);
  } catch {
    return null;
  }
}
