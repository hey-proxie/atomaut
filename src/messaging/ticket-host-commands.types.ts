/** What one command printed and the code it returned. */
export type CommandOutcome = { code: number; out: string; err: string };

/** A host on disk: the directory commands run from (holding the decoy project), the host file, the `HOME` of the commands and their environment. */
export type Host = { cwd: string; hostPath: string; home: string; env: Record<string, string | undefined> };

/** The options of a host: whether its host file is named in `$ATOMAUT_HOST`, or found through the pointer file. */
export type TicketHostOptions = { named?: boolean };

/** The two lines a command writes to: its output and its errors. */
export type CommandStreams = { out: (line: string) => void; err: (line: string) => void };

/** A command that runs over its streams and gives its exit code. */
export type StreamedCommand = (streams: CommandStreams) => Promise<number>;

/** Work that gives a value when it is done. */
export type Work<T> = () => Promise<T>;

/** Puts the directory a test entered back as it was. */
export type Restore = () => void;

/** What a run of a delivery did: its exit code, undefined when it did not exit, and what it wrote to stderr. */
export type ExitOutcome = { code: number | undefined; stderr: string };

/** The error that stands in for `process.exit`: it carries the code it was given. */
export type ExitCodeError = { code?: number };

/** The capture of stderr, and the restore of `process.exit` and `process.stderr.write`. */
export type TrapExit = { stderr: () => string; restore: () => void };
