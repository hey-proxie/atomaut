import type { MemoryRepository } from "../../lib/git/memory-repository.test.support.ts";

/** The repository each folder is, the first and every clone of it. */
export type Repositories = Map<string, MemoryRepository>;

/** The repository a folder is. It throws when the folder is neither one nor a clone of one. */
export type RepositoryAt = (directory: string) => MemoryRepository;

/** One question put to a repository; it throws when git would fail. */
export type RepositoryQuestion = () => string;

/** The history questions `memoryPlanGit` answers from the commit graph. */
export type HistoryQuestion = "mergeBase" | "commitOf" | "isCommit" | "firstParentLine" | "mergesSince" | "merges" | "namesBetween";
