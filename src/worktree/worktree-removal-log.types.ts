import type { appendFileSync } from "node:fs";
import type { worktreeOwner } from "./worktree-owner-file.ts";

/**
 * One line of the removal log: the tree removed, who asked, and what happened to it. `branch` is the branch it had checked out, `null` for a detached tree.
 * `owner` is what the caller already read from the tree's owner file (`of: null` when the tree has none); when it is left out, the log reads that file itself.
 */
export type RemovalRecord = { path: string, caller: string, reason: string, event: "removing" | "removed" | "refused" | "failed", branch: string | null, owner?: Readonly<{ of: string | null }>, detail?: string };

/** The seams of writing a removal line: where the log is, the clock, the append and the owner read. */
export type RemovalLogDependencies = { env?: NodeJS.ProcessEnv; now?: () => Date; append?: typeof appendFileSync; owner?: typeof worktreeOwner; };
