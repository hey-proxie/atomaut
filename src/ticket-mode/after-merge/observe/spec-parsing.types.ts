// @ts-check
/** The fields a plan gives a spec of the second family beside `Observe:`. */
export type ObserveFields = Readonly<{ pass?: string; window?: string }>;

/** The shortest window a spec may have, and the words that name it. */
export type WindowFloor = Readonly<{ ms: number; words: string }>;
