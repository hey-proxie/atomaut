/** What a git run is given beyond its arguments: its standard input, and variables for its environment. */
export type GitGiven = Readonly<{ input?: string; env?: Record<string, string> }>;

/** Runs git in a folder and answers its output; throws when git cannot answer. The hook's own, so this module starts no program. */
export type GitRun = (cwd: string, commandArguments: string[], given?: GitGiven) => string;

/** Runs git in one checkout. */
export type Git = (commandArguments: string[], given?: GitGiven) => string;

/** One side of a comparison: the commit it is from and the commit or tree it is to. */
export type Range = Readonly<{ from: string; to: string }>;

/** What the run's search roots hold that names its checkouts. */
export type SearchRoots = Readonly<{ worktreeRoot: string }>;
