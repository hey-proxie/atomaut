/** Turns a source file name into the name a test file must carry for one naming rule. */
export type FileNamingSpelling = (file: string) => string;

/** A verdict whose reason may be absent. */
export type MaybeReasonedVerdict = { reason?: string };
