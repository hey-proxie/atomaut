// @ts-check
/** The types of the board's log kinds: whose log a line is, and the rule that names a kind. */

/** Whose log a line is: the instance (`ticket:serve`) or the watchdog (`ticket:watchdog`). */
export type LogUnit = "instance" | "watchdog";

/** Whether a line of `unit`'s log, with its text, is of one kind. */
export type KindRule = (unit: LogUnit, text: string) => boolean;
