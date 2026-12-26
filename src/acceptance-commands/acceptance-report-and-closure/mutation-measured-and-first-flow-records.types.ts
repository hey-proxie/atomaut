/** A diff reading: the files it changes and, when the reader says, the files it adds; or why the diff could not be read. */
export type DiffReading = { ok: true, files: string[], added?: string[] } | { ok: false, why: string };

/** A record check's verdict: whether it passes, and the line the report prints for it. */
export type RecordVerdict = { ok: boolean; line: string; };

/** The pull request's body and its diff reading, which a record check reads. */
export type RecordInput = { body: string | null | undefined; diff: DiffReading; };

/** The scan of a body's `## Measured` sections: whether it is inside a fence, and the section being read, if any. */
export type MeasuredScan = { inFence: boolean; current: string[] | null; };
