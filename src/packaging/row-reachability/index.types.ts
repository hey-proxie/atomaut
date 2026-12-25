/** Runs one git command with its arguments, and returns what it printed. */
export type GitRunner = (arguments_: string[]) => string;

/** Removes what a fixture made. */
export type Cleanup = () => void;

/** An error a git command throws, with the exit status it failed with. */
export type ExitStatusError = { status?: number };
