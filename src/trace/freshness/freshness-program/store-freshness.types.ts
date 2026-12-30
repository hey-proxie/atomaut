import type { TranscriptRoot } from "./transcript-roots.types.ts";

/** The inputs of a reading of the store's freshness. */
export type StoreFreshnessInput = { storePath: string; now: number; roots: TranscriptRoot[]; };
