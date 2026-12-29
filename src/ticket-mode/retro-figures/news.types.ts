import type { Tally, TallySection } from "./figures.types.ts";

/** A tally whose period before was read. */
export type ComparedTally = Tally & Readonly<{ before: number }>;

/** One thing new to the retro or doubled: what identifies it across workings-out, and its words. */
export type NewsItem = Readonly<{ id: string; section: TallySection; words: string }>;

/** `GET /api/retro/news`: the lines of the last worked-out answer, newest qualification first, none before there is one. */
export type NewsRead = Readonly<{ items: readonly string[] }>;

/** When each item first qualified, by its id. */
export type Since = Record<string, number>;

/** The items of one working-out, and whether every source was read for it. */
export type WorkedOut = Readonly<{ items: readonly NewsItem[]; isWhole: boolean }>;
