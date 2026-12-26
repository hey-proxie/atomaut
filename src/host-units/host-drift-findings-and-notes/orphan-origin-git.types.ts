/** Runs `git` with the given arguments in this repository, and gives its output. */
export type GitRunner = (arguments_: string[]) => string;

/** The options of the orphan reads: the folder the shipped units are in, and the `git` runner, for tests. */
export type OrphanGitOptions = { shippedDir?: string; git?: GitRunner; };
