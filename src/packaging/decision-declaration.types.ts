/** A function that takes one chunk of text written to a stream and reports whether the stream accepted it. */
export type StderrWrite = (text: string) => boolean;

/** The code whose standard error is captured while it runs. */
export type StderrBody<T> = () => T;

/** What a captured run returned, beside the standard error text it wrote. */
export interface CapturedStderr<T> { value: T; err: string }

/** The stream whose `write` method the capture replaces. */
export interface StderrHolder { write: StderrWrite }

/** A test body that works inside the temporary directory it is given. */
export type TemporaryDirectoryBody = (directory: string) => void;

/** The options of a backlog of queued orders: how many, when they were written, and the gap between them. */
export interface BacklogOptions { count: number; now: number; gap?: number }

/** One queued order in a backlog, with the session it waits for and when it was queued. */
export interface BacklogOrder { id: string; session: string; prompt: string; queuedAt: number }

/** A queued entry whose declaration may be missing, because an entry written before the field existed has none. */
export interface DecisionFlagged { decision?: boolean }
