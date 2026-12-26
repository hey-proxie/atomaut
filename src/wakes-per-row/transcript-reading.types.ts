/** The types of transcript-reading.ts. */
import type { Wake } from "./index.types.ts";

/** The wakes read from a transcript so far, and the index of each compaction summary line among them. */
export type FoundTranscriptLines = { wakes: Wake[]; compactionLines: number[]; };
