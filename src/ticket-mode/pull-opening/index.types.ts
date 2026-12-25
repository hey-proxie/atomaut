/** A synchronous `git` in a worktree: the arguments it is given, and its output. */
export type GitSync = (commandArguments: string[]) => string;

/** An asynchronous `git` in a worktree: the arguments it is given, and its output, once it has run. */
export type GitAsync = (commandArguments: string[]) => Promise<string>;
