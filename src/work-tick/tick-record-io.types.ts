/** The types of tick-record-io.ts. */

/** A refused write: the reason the tick record cannot be named nor created. */
export type TickRecordRefusal = { refusal: string };

/** The repository and the number of the row the tick record lives on. */
export type TickRecordRow = { repo: string; issue: number; };

/** Runs one of the code host's commands with its arguments, and gives its output. */
export type GhCommandRunner = (commandArguments: string[]) => string;
