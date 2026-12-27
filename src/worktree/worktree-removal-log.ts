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
import type { DetachedTree, NoOwner, RemovalLogDependencies, RemovalRecord } from "./worktree-removal-log.types.ts";

/** Overrides the log's path: a test must not write the host's real record. */
export const REMOVAL_LOG_ENV = "A11Y_WORKTREE_REMOVAL_LOG";

/** The branch of a tree with none checked out. */
export const DETACHED_TREE: DetachedTree = { detached: true };

/** The owner of a tree that has none. */
export const NO_OWNER: NoOwner = { noOwner: true };

/**
 * APPEND one line saying who asked for a removal, and what the tree's own owner file read at that moment.
 * THROWS when the line cannot be written: the caller refuses the removal, because a delete nobody can see in
 * the log is the defect this file exists to end, and a disk that cannot take a line is not a moment to delete.
 *
 * `record` is the line to write. `deps.environment` says where the log is, `deps.now` stamps it, `deps.append` writes it and `deps.owner` reads the tree's owner file when `record` carries none.
 * @param record the line to write
 * @param options the seams of the write
 * @param options.env the variables the log's location is read from, as `environment`
 * @param options.now the clock that stamps the line
 * @param options.append the writer of the line
 * @param options.owner the reader of the tree's owner file
 */
export function recordRemoval(record: RemovalRecord, { env: environment = process.env, now = () => new Date(), append = appendFileSync, owner = worktreeOwner }: RemovalLogDependencies = {}) {
  const file = removalLogPath(environment);
  mkdirSync(dirname(file), { recursive: true });
  const line = { at: now().toISOString(), pid: process.pid, ...record,
    ...(record.branch === undefined ? {} : { branch: writtenBranch(record.branch) }),
    owner: record.owner === undefined ? safeOwner(record.path, owner) : writtenOwner(record.owner) };
  append(file, `${JSON.stringify(line)}\n`);
}

/**
 * The branch as the log writes it: the name, or `null` for a detached tree.
 * @param branch the branch the caller gives
 */
function writtenBranch(branch: string | DetachedTree): string | null {
  return typeof branch === "string" ? branch : null;
}

/**
 * The owner as the log writes it: the caller's owner, or `null` for a tree with none.
 * @param owner the owner the caller gives
 */
function writtenOwner(owner: string | NoOwner): string | null {
  return typeof owner === "string" ? owner : null;
}

/**
 * The log's path: `environment`'s override, else the default home.
 * @param environment the variables the override is read from
 */
export function removalLogPath(environment: NodeJS.ProcessEnv = process.env): string {
  return environment[REMOVAL_LOG_ENV] ?? defaultRemovalLog();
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
