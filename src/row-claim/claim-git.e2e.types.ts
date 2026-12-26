/** A git, run as `git(cwd, ...commandArguments)`, that returns what it printed and throws where git would fail. */
export type Git = (cwd: string, ...commandArguments: string[]) => string;

/** The exit status of a git that failed, when the error carries one. */
export type GitFailure = { status?: number };
