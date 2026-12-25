import type { State } from "./claim-git-memory-state.test.support.types.ts";

/** One repository of the in-memory git: whether a folder is one of its trees, the answer to a command asked in it, and what it holds. */
export type Repository = { holds: (folder: string) => boolean; answer: (folder: string, commandArguments: string[]) => string; state: State };

/** A branch that `checkout -b`, `worktree add -b` or `-B` makes: its name, the commit it starts at, and whether an existing branch of that name is reset. */
export type NewBranch = { name: string; sha: string; reset: boolean };
