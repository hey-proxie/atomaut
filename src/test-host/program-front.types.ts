/** A function that starts a program, as `node:child_process` has it. */
export type Start = (...commandArguments: unknown[]) => unknown;

/** The replacements of the functions that start a program, by name. */
export type Answering = Readonly<Record<string, unknown>>;

/** Puts back the replacements that were answering before. */
export type Restore = () => void;

/** Gives what a call for `program` goes to now; read at each call, so a start made later is answered by what answers then. */
export type AnsweringNow = (program: unknown) => Start;

/** What the stand keeps on `globalThis`: the replacements answering now, the programs started all the same, and whether the stand is in front. */
export type State = { answering?: Answering; started?: readonly string[]; standing?: boolean };
