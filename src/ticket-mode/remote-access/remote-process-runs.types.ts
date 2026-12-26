/** How a process ended: its exit code, null when a signal ended it, and the end of what it wrote to stderr. */
export type Exit = Readonly<{ code: number | null; stderr: string }>;

/** How a run that is waited for ended: its exit, and the start of what it wrote to stdout. */
export type RunResult = Exit & Readonly<{ stdout: string }>;

/** The stdout and stderr a running child has written so far, read when they are asked for. */
export type CapturedOutput = Readonly<{ stdout: () => string; stderr: () => string }>;

/** A process started detached: how it ends, and how to stop it. */
export type DetachedRun = Readonly<{ exited: Promise<Exit>; stop(): void }>;

/** What a waited-for run calls with its result, once. */
export type RunDone = (result: RunResult) => void;
