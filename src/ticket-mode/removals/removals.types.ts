/** The record of the tickets a person took off the board (HEY-574). Types only. */

/** One person's Remove: when it happened, and who did it. */
export type Removal = Readonly<{ at: number; who: string }>;

/** The removals that still hold, by ticket key. */
export type Removals = Readonly<Record<string, Removal>>;
