/**
 * Types of `comparison.ts`.
 */
import type { Checked, Note } from "./triage.types.ts";

/** A sorting done by hand: the word it gave each note, and how many tickets came of it. */
export type HandSorting = Readonly<{ verdicts: ReadonlyMap<string, string>; tickets: number }>;

export type Compared = Readonly<{ note: Note; verdict: Checked | undefined; ours: string; theirs: string }>;
