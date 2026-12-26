import type { appendFileSync } from "node:fs";
import type { worktreeOwner } from "./worktree-owner-file.ts";

/**
 * One line of the removal log: the tree removed, who asked, and what happened to it. `branch` is the branch it had checked out, `null` for a detached tree and left out by a caller that does not read it.
 * `owner` is what the caller already read from the tree's owner file (`null` when it has none); when it is left out, the log reads that file itself.
 */
export type RemovalRecord = { path: string, caller: string, reason: string, event: "removing" | "removed" | "refused" | "failed",
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- a detached tree gives null (row-claim/claim-worktree-removal.ts, prune-worktrees/removal-and-log.ts), and the scratch, review-checkout and prune-tmp lines leave it out, which keeps the key out of the written JSON
  branch?: string | null,
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- prune-tmp/tree-removal.ts writeRemovingLine gives null for trees with no owner, and the other removers leave it out so that the log reads the owner file
  owner?: string | null,
  detail?: string };

/** The seams of writing a removal line: where the log is, the clock, the append and the owner read. */
export type RemovalLogDependencies = { env?: NodeJS.ProcessEnv; now?: () => Date; append?: typeof appendFileSync; owner?: typeof worktreeOwner; };
