/** The tick a record last holds, with the boot it ran in. */
export type LastRecordedTick = { tickMs: number; bootId: string | null; };

/** Where a record row sits in its file, for a message that names it. */
export type RecordRowPosition = { index: number; recordPath: string; };
