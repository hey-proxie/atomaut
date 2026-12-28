import type { writeFileSync } from "node:fs";

import type { worktreeOwner } from "./worktree-owner-file.ts";

/** The seam for asking who owns a worktree. */
export type WhoseDependencies = { owner?: typeof worktreeOwner; };

/** The seam for writing a worktree's owner file. */
export type StampDependencies = { write?: typeof writeFileSync; };
