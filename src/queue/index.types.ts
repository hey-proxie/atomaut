/** What one `git` call returned: its exit status, and its standard output. */
export type GitResult = { status: number; stdout: string; };

/** Runs `git` with the given arguments, and returns its status and output. */
export type GitRunner = (commandArguments: string[]) => GitResult;

/** Runs `git` with the given arguments, and returns its standard output as text. */
export type GitTextRunner = (commandArguments: string[]) => string;
