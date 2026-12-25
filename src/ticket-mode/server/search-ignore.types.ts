/** One file the board writes its ignore block into, and the patterns that block holds. */
export type IgnoreJob = Readonly<{ path: string; patterns: readonly string[] }>;

/** Receives one line that says what could not be done. */
export type IgnoreLog = (line: string) => void;

/** What {@link writeSearchIgnores} reads and writes, and where it says what it could not do. */
export type IgnoreSeams = Readonly<{ read: (path: string) => string | null; write: (path: string, text: string) => void; log: IgnoreLog }>;

/** Runs a body of work, which may throw. */
export type WorkBody = () => void;
