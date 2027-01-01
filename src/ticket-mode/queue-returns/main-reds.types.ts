/** One stretch a check was seen red on a default branch: the first and last look that saw it, and `over` once a later look saw it passing. */
export type RedSpan = Readonly<{ first: number; last: number; over?: true }>;

/** The stretches of each check of one repository, by name. */
export type MainReds = Readonly<Record<string, readonly RedSpan[]>>;

/** The record of every repository, by slug. */
export type RedRecord = Readonly<Record<string, MainReds>>;

/** The write that waits its turn. */
export type Next = () => Promise<void>;

/** What one read of a default branch saw, and when. */
export type Look = Readonly<{ failing: ReadonlySet<string>; passing: ReadonlySet<string> | null; now: number }>;

/** What one look saw of one check, and when. */
export type MainSeen = Readonly<{ isRed: boolean; isPassing: boolean; now: number }>;
