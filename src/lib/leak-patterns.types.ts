/** One leak found in a text: the name of the pattern that matched, and the text it matched. */
export type LeakFound = { name: string; value: string; };

/** A leak a body carries: the line it is on, and the leak found there. */
export type Offender = { line: string; leak: LeakFound; };
