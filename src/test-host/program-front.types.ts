/** A function that starts a program, as `node:child_process` has it. */
export type Start = (...commandArguments: unknown[]) => unknown;

/** The replacements of the functions that start a program, by name. */
export type Answering = Readonly<Record<string, unknown>>;

/** Puts back the replacements that were answering before. */
export type Restore = () => void;

/** Gives the replacements answering now; read at each call, so a start made later is answered by what answers then. */
export type AnsweringNow = () => object;

/** What the stand keeps on `globalThis`: the replacements answering now, and whether the stand is in front. */
export type State = { answering?: Answering; standing?: boolean };
