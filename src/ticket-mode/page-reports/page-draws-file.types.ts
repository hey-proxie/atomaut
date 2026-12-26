/** The options of the draws file writer: the clock and the log. */
export type Options = Readonly<{ now?: () => number; log?: (line: string) => void }>;

/** Reads the time in ms since the epoch. */
export type ReadTime = () => number;

/** Says what failed, by the error it failed with. */
export type NoteFailure = (error: unknown) => void;

/** Appends one line to the draws file. */
/** Says that a write was not written, by the error it failed with: always false. */
export type Unwritten = (error: unknown) => boolean;

export type AppendLine = (line: string) => Promise<void>;
