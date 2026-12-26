/** How a lock asks about processes: whether a pid exists, and when it started. */
export type Processes = { exists: (pid: number) => boolean; startOf: (pid: number) => string | null };

/** Options of taking the lock: the pid to write and the process questions, each optional. */
export type LockOptions = { pid?: number } & Partial<Processes>;

/** A lock taken at a path, with the way to release it. */
export type HeldLock = { path: string; release: () => void };

/** One turn of taking the lock: which turn it is and the pid trying. */
export type LockTaker = { turn: number; pid: number };

/** The owner a lock file names: a pid and its start time. */
export type LockOwner = { pid: number; startOf: Processes["startOf"] };

/** A failed create of the lock file: the error and the turn it happened on. */
export type LockFailure = { error: unknown; turn: number };

/** Who a lock file names: its pid and the start time it recorded, or null when it has none. */
export type LockHolder = { pid: number; start: string | null };
