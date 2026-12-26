/** A git, run as `git(cwd, ...commandArguments)`, that returns what it printed and throws where git would fail. */
export type Git = (cwd: string, ...commandArguments: string[]) => string;

/** A step is a command asked in the clone, or a file written in it. `OTHER` is a commit pushed to origin's `main` from elsewhere. */
export type Step = string[] | { write: string; text: string };

/** What the answers are asked with: the git that answers, the folder it answers in, and the names given to commits. */
export type Asked = { git: Git; directory: string; named: (sha: string) => string };

/** The exit status of a git that failed, when the error carries one. */
export type GitFailure = { status?: number };
