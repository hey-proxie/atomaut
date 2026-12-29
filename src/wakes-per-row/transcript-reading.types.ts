/** The types of transcript-reading.ts. */
import type { Wake } from "./index.types.ts";

/** The wakes read from a transcript so far, the index of each compaction summary line among them, and why it cannot be read. */
export type FoundTranscriptLines = { wakes: Wake[]; compactionLines: number[]; failures: string[] };
