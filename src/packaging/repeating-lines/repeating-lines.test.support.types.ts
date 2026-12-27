/** The options of a journal: whether its last tick has finished. */
export interface JournalOptions { lastFinished?: boolean }

/** Makes the raw lines of one tick, from the tick's index. */
export type TickLines = (index: number) => string[];
