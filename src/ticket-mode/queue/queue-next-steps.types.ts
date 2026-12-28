import type { Queue } from "./queue-entries-and-outcomes.ts";

/** What a run with no pull request is made from in the tests: its ticket's description, and fields set over its entry. */
export type NoPullEnding = Readonly<{ description?: string; over?: Partial<Queue["entries"][number]> }>;
