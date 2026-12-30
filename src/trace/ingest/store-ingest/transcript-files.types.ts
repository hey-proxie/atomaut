/**
 * The types of `transcript-files.ts`.
 */

import type { Stats } from "node:fs";

/** The roots of the transcripts an ingest looks at, and the earliest modification time read. */
export type TranscriptRoots = { root: string; codexRoot: string | null; since: number; };

/** A transcript found under a root, with its stat. */
export type FoundTranscript = { file: string; stat: Stats; };

/** The directory entry and the bounds of a walk over the transcripts. */
export type TranscriptWalk = { path: string; since: number; depth: number; };
