/**
 * The types of `snapshot.ts`.
 */

/** The live files one comparison reads. */
export type Live = { store: string; home: string; cache: string; };

/** The snapshot being taken. */
export type Snapshot = { into: string; moved: [string, string][]; };

/** The part of the inputs that is no file: the time the transcripts are taken from, and the rows' repository. */
export type SnapshotSettings = { since: number; rowRepo: string; };

/** One folder of transcripts to take into the snapshot: its name there, and the time from which its files are taken. */
export type TranscriptFolder = { name: string; since: number; };
