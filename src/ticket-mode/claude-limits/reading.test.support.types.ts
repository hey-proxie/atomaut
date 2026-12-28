// @ts-check
/** The types of the test support of Claude's allowance. */

/** Each window of a status line's text as its percentage used and its reset (epoch ms). */
export type Figures = Readonly<{ fiveHour?: readonly [number, number]; week?: readonly [number, number] }>;
