/** What git answers for the trees a checkout is made of: the worktree's and the primary checkout's `.git` paths. */
export type Directories = () => readonly string[];

/** What the runner did with a command: its status, and each run with the folder it ran in. */
export type RanCommand = { status: number; runs: [string, string][] };
