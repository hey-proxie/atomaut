/** How many times in a row each name has missed. A name that answered is not in it. */
export type Misses = Map<string, number>;

/** What a caller says of a miss: `first` of one alone, `again` of the one that makes it an error. */
export type MissWords = Readonly<{ first: string; again: string }>;

/** What one more miss comes to: whether it is the first in a row, and the line to log, or null when nothing is left to say. */
export type Miss = Readonly<{ isFirst: boolean; line: string | null }>;
