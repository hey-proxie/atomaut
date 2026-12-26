// @ts-check

/** The files `reading:put` touches, so a test gives its own: a file's text (it throws when there is none), and a file written atomically. */
export type PutFiles = Readonly<{ read: (path: string) => string; writeAtomically: (path: string, text: string) => void }>;

/** What the command answers: the exit code and the line it prints (on stdout for 0, on stderr otherwise). */
export type PutResult = Readonly<{ code: 0 | 2; out: string }>;

/** The text of a file that was read, or the line that says why it was not. */
export type ReadTextResult = Readonly<{ ok: true; text: string }> | Readonly<{ ok: false; out: string }>;

/** A file's text, as it is queued for the board of the host whose state directory is `stateDirectory`. */
export type QueueRequest = Readonly<{ file: string; text: string; stateDirectory: string }>;

/** The files of a test: the file system held in memory, and what was written to it, by path. */
export type MemoryFiles = PutFiles & { written: Record<string, string> };
