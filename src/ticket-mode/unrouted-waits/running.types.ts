/** Whether the board's version holds a pull request: `running`, `not-running`, `elsewhere` for one of another repository, or unknown with the reason. */
export type FixRunning = "running" | "not-running" | "elsewhere" | Readonly<{ unknown: string }>;

/** The merge asked about: its ticket, and the commit that merged it when the run log records one. */
export type FixMerge = Readonly<{ key: string; commit?: string }>;

/** Which of the commits asked about the board's version holds, or why its history could not be read. */
export type CommitsHeld = Readonly<{ held: ReadonlySet<string> }> | Readonly<{ unknown: string }>;

/** `git -C <cwd> <args>`: its exit status (null when it could not run) and its output. A test injects it. It never rejects. */
export type Git = (cwd: string, commandArguments: readonly string[]) => Promise<Readonly<{ status: number | null; stdout: string }>>;

/** The seams {@link fixRunning} and {@link commitsHeld} take: the folder the board's process started from, and how git is run. Both are optional. */
export type FixSeams = Readonly<{ toolRoot?: string; git?: Git }>;

/** The seams {@link mergeRunning} is given: the folder the board's process started from, and how git is run. */
export type MergeSeams = Readonly<{ toolRoot: string; git: Git }>;

/** What an error raised by a git run carries: its exit code, when it has one. */
export type ExecFailure = { code?: unknown };

/** A reason an answer is unknown: what could not be read, and why. */
export type UnknownReason = Readonly<{ unknown: string }>;

/** A pull request's address, read: its repository, as `owner/repo` lowercased, and its number. */
export type PullRequestAddress = Readonly<{ repo: string; number: number }>;

/** A version of the tool: the repository that holds it, the revision that is it, and what the log calls it. */
export type Version = Readonly<{ repo: string; rev: string; name: string }>;

/** What a git run answered in a test: its exit status and its output. */
export type GitAnswer = { status: number; stdout: string };

/** An error that carries the exit status of the git run that raised it, when it has one. */
export type ExitError = { status?: number };
