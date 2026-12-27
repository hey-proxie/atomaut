/** A file's text; throws when it cannot be read. */
export type ReadText = (path: string) => string;

/** The fields of a process's `/proc/<pid>/stat` that the pass reads: its name, its parent, its terminal and its start time in clock ticks. */
export type ProcStat = Readonly<{ comm: string; ppid: number; tty: number; started: number }>;

/** The board user's uid and the time of the boot that a listing of processes reckons their start times from. */
export type ListingBasis = Readonly<{ own: number; boot: number }>;

/** A read that gives a value, which throws when there is none. */
export type ReadValue<T> = () => T;

/** The user manager's `systemctl` with `commandArguments`: answers its stdout. */
export type AskManager = (commandArguments: readonly string[]) => Promise<string>;
