// @ts-check
/** The types of `directory-command.ts`: the command and the directory it writes into. */

/** The command that could not write, and the directory it was given (`dir` is the name of that directory in the command line's terms). */
export type WriteTarget = Readonly<{ command: string; dir: string }>;
