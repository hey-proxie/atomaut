import type { ClassGroup, ClassRepeatFact, Filing } from "../failures/class-repeat-program.ts";

/** The filing made for each class, by class id: the row it was filed as, or the refusal. */
export type FilingsByClass = Record<string, Filing>;

/** The inputs of the class-repeat readings: the tick's instant, and the class-repeat fact read this tick (`null` or unreadable when the read was refused). */
export type ClassRepeatReadingsInput = { now: number; classRepeat: ClassRepeatFact | null; };

/** The inputs of the repeat readings over the class groups read: the instant, the filings, the groups, and the signal's name. */
export type RepeatReadingsInput = { now: number; filings: FilingsByClass | undefined; groups: ClassGroup[]; signal: string; };

/** The inputs of one tripped class reading: the signal, the repeating class's group, the counts text beside it, and the filing tried for it. */
export type ClassRepeatTrippedInput = { signal: string; group: ClassGroup; beside: string; filing?: Filing; };
