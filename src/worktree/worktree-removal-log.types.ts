import type { appendFileSync } from "node:fs";

import type { worktreeOwner } from "./worktree-owner-file.ts";

/** A tree with no branch checked out, a detached HEAD: the line writes `branch` as `null`. */
export type DetachedTree = Readonly<{ detached: true }>;

/** A tree whose caller found no owner: the line writes `owner` as `null`, where a left-out owner makes the log read the owner file itself. */
export type NoOwner = Readonly<{ noOwner: true }>;

/**
 * One line of the removal log: the tree removed, who asked, and what happened to it. `branch` is the branch it had checked out, or {@link DetachedTree} for a detached tree;
 * a caller that does not read it leaves it out. `owner` is what the caller already read from the tree's owner file, or {@link NoOwner} when it has none; when it is left out, the log reads that file itself.
 */
export type RemovalRecord = { path: string, caller: string, reason: string, event: "removing" | "removed" | "refused" | "failed",
  branch?: string | DetachedTree,
  owner?: string | NoOwner,
  detail?: string };

/** The seams of writing a removal line: where the log is, the clock, the append and the owner read. */
export type RemovalLogDependencies = { env?: NodeJS.ProcessEnv; now?: () => Date; append?: typeof appendFileSync; owner?: typeof worktreeOwner; };
