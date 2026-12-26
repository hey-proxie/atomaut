/** The options of a journal: whether its last tick has finished. */
export interface JournalOptions { lastFinished?: boolean }

/** Makes the raw lines of one tick, from the tick's index. */
export type TickLines = (index: number) => string[];

/** One order the gate prints on standard output: its cause, the session it goes to, and its prompt. */
export interface GateOrder { cause: string; session: string; prompt: string }

/** A project copied into a test directory, and the host file that points at it. */
export interface FixtureProject { project: string; host: string }
