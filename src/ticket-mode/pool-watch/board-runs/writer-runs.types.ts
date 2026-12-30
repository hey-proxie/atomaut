import type { RunPlace } from "../../pool/pool-paths.types.ts";

/** The status of a new-ticket run as a look read it, and whether the look was quick. */
export type WriterMissedRead = Readonly<{ seen: string | undefined; quick: boolean }>;

/** The status of a new-ticket run as it was read, and whether the look was quick. */
export type WriterEndRead = Readonly<{ seen: string; quick: boolean }>;

/** A look at a new-ticket run's pane for its dialogs: where the run is, its status, and whether the look is quick. */
export type DialogLook = Readonly<{ place: RunPlace; seen: string; quick: boolean }>;

/** The waiting file a stop hook writes, read for its question. */
export type WaitingFile = { question?: unknown };
