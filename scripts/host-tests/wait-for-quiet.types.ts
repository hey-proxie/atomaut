import type { Attempted } from "../../src/lib/attempt.types.ts";

/** Waits `ms` milliseconds between two looks at the disk. */
export type Wait = (ms: number) => Promise<unknown>;

/** One look at the disk: the lines of a quiet one or why it was not, and how many looks in a row were quiet with it. */
export type Look = Readonly<{ found: Attempted<string>; inRow: number }>;
