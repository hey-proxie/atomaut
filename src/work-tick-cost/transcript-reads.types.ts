/** The types of transcript-reads.test.ts. */

/** When a transcript was last written: its session, how long before `now` its last write is, and `now`. */
export type TranscriptTiming = { session: string; ageMs: number; now: number };

/** A transcript file of the test: its name, its lines, and its modification time in seconds. */
export type TranscriptFile = { name: string; lines: string[]; mtime: number };
