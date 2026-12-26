import type { memoryRows } from "./row-git-memory.test.support.ts";

/** The memory repository the walk tests read from. */
export type Rows = ReturnType<typeof memoryRows>;

/** What a held-region read is given: the Region body, the PR state and the git runner. */
export type HeldByOptions = { body?: string; state?: string; run?: Rows["run"] };
