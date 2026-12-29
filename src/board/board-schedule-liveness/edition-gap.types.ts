/** What the edition gap is measured from: the newest edition's day, the clock, and whether a summary was written for a day. */
export type EditionGapInput = { lastDay: string | null; now: Date; hasSummary: (day: string) => boolean; };

/** A day between the last edition and today, and whether a summary was written for it. */
export type MissedDay = { day: string; summary: boolean; };
