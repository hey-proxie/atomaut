import type { Dirent } from "node:fs";

import type { Budget } from "./bounded-removal.ts";

/** Answers the path when removing it is allowed, and throws when it is not: every removal passes through one (`requirePrivate` for a run's directory, a root's own check for another). */
export type Guard = (path: string) => string;

/** The scope of one batch of removals: the directory, the guard every path passes, and the budget left. */
export type RemovalScope = Readonly<{ directory: string; guard: Guard; budget: Budget }>;

/** One entry of a directory to remove, with the scope it is removed in. */
export type EntryRemoval = Readonly<{ directory: string; entry: Dirent; guard: Guard; budget: Budget }>;
