import type { MemoryPrimary } from "./update-primary-git-memory.test.support.types.ts";

/** A primary clone of the test's two, its folder, its linked worktree and its in-memory git state. */
export type ClonedPrimary = { primary: string; worktree: string; state: MemoryPrimary };

/** Where `primary:update` runs: the directory it is run from, its arguments and its environment. */
export type MoveInvocation = { cwd: string; argv?: string[]; env: Record<string, string | undefined> };
