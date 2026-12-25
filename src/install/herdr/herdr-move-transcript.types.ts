import type { MacStandIn } from "./herdr-move-mac.types.ts";

/** One transcript to write: its file name, the stand-in Mac it is a move on, and the unit's start limit when the case sets one. */
export type Case = Readonly<{ file: string; mac: Omit<MacStandIn, "home">; limitMs?: number }>;

/** What one move printed: its lines, and whether the move ended within its bound. */
export type Transcript = Readonly<{ lines: string[]; ended: boolean }>;

/** One transcript that was written: its absolute path, its file name, and whether its move ended. */
export type Written = Readonly<{ path: string; file: string; ended: boolean }>;

/** The transcripts written into a folder: their absolute paths in order, and the file names of the moves that did not end. */
export type WrittenTranscripts = { paths: string[]; unfinished: string[] };

/** What `main` returned for one command line, and what it said through its output. */
export type MainRun = { code: number; said: string[] };
