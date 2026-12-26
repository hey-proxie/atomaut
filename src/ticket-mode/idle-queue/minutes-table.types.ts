import type { Queue } from "../queue/queue-entries-and-outcomes.ts";

/** What the command reads: the board's queue, and the clock. */
export type MinutesDependencies = Readonly<{ queue: () => Queue; now: () => number }>;

/** The command's exit code, and what it prints: on stderr when the code is not 0. */
export type MinutesResult = Readonly<{ code: 0 | 1; out: string }>;
