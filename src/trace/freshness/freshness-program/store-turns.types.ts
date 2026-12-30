/** A chunk of the store read from its end: where the chunk before it stops, the head of the line it began in the middle of, and its whole lines. */
export type Chunk = { end: number; carry: Buffer; lines: string[] };

/** A split of a chunk's bytes: the head of its first line, and its whole lines. */
export type SplitLines = { carry: Buffer; lines: string[] };

/** A turn of the store: its time, and the transcript it was built from (absent for a turn that has none). */
export type StoredTurn = { at: number; transcript?: string };
