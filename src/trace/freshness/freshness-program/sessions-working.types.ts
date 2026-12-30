import type { TranscriptRoot } from "./transcript-roots.types.ts";

/** The inputs of whether a session is working. */
export type SessionsWorkingInput = { roots: TranscriptRoot[]; now: number; windowMs?: number; };
