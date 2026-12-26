import type { PauseReading } from "./retro-window-and-journal-patterns.types.ts";

/** A figure the report compares against the earlier reading: its id, its label, which way is better, and whether an unread figure today is undefined. */
export type ReadingDeclaration = { id: string; label: string; better: "lower" | "higher"; undefinedToday?: boolean; };

/** The options of `compareReadings`: the declared figures, and the Claude pause the figures are read beside. */
export type CompareOptions = { declarations?: readonly ReadingDeclaration[]; pause?: PauseReading | null; };
