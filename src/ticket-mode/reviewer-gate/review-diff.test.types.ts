import type { memoryReview } from "./review-tree/review-git-memory.test.support.ts";

/** The stand-in repositories a diff test runs on: its origin and its clone, as `memoryReview` makes them. */
export type DiffWorld = ReturnType<typeof memoryReview>;

/** What the stand-in code host lists for a pull request: its changed files and the merge base. */
export type CodeHostList = { files: string[]; mergeBase: string };
