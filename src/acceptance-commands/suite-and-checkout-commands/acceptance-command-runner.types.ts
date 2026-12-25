/** Where a command runs: the directory, and the environment it runs with when one is given. */
export type CommandWhere = { cwd: string; env?: NodeJS.ProcessEnv };

/** The two programs the runner starts: git, for the trees, and the shell, for the command. */
export type RunnerActs = Readonly<{ dirsOf: (cwd: string) => readonly string[]; exitStatus: (command: string, where: CommandWhere) => number }>;

/** The seams of one run: the child's environment, where the process was started, and what starts the programs. */
export type RunOptions = { env?: NodeJS.ProcessEnv; cwd?: string; acts?: RunnerActs; };

/** The top level of a git working tree, and the primary checkout of the repository it belongs to, or null when there is none. */
export type RunnerTree = { worktree: string; primary: string | null; };

/** A command with its leading `cd` rewritten to the worktree, and the line that says so. */
export type LeadingCdRewrite = { command: string; line: string; };

/** A leading `cd` target as the command wrote it: the quote it was wrapped in, and the path inside it. */
export type QuotedCdTarget = { quote: string; target: string; };

/** What a leading `cd` rewrite is built from: the command, its match, the quoted target, and the checkouts it moves between. */
export type LeadingCdRequest = { command: string; match: RegExpExecArray; quote: string; target: string; relative: string; primary: string; worktree: string; };

/** The failure a child process throws, as far as the runner reads it: the exit status, when there is one. */
export type ExecFailure = { status?: number };
