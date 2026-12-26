import type { appendFileSync } from "node:fs";
import type { worktreeOwner } from "./worktree-owner-file.ts";

/** One line of the removal log: the tree removed, who asked, and what happened to it. */
export type RemovalRecord = { path: string, caller: string, reason: string, event: "removing" | "removed" | "refused" | "failed", branch?: string | null, owner?: string | null, detail?: string };

/** The seams of writing a removal line: where the log is, the clock, the append and the owner read. */
export type RemovalLogDependencies = { env?: NodeJS.ProcessEnv; now?: () => Date; append?: typeof appendFileSync; owner?: typeof worktreeOwner; };
