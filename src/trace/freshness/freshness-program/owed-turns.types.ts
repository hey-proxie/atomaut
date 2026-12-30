import type { TranscriptRoot } from "./transcript-roots.types.ts";

/** The inputs of the messages owed a turn: the transcript roots, and the time of the reading. */
export type OwedTurnsInput = { roots: TranscriptRoot[]; now: number; };
