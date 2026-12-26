import type { LastTurn } from "./index.types.ts";

/** The seat's context: its last turn, read from the transcripts of its working folder. */
export type LiaisonContext = { lastTurn: (folder: string) => LastTurn | null };
