import type { MemoryRepository } from "./worktree-git-memory.ts";

/** A primary checkout made in memory: its root, the commit at its tip and its repository. */
export type Primary = { root: string, tip: string, repo: MemoryRepository };
