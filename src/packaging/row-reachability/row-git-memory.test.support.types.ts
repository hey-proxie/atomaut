import type { MemoryRepository } from "../../lib/git/memory-repository.test.support.ts";

/** A branch's file to write: its path, and the text written (`changed` by default). */
export type BranchWrite = { path: string; text?: string };

/** The answer of a stand-in git command to a repository, from the words that follow the command's own. */
export type CommandAnswer = (repository: MemoryRepository, rest: readonly string[]) => string;
