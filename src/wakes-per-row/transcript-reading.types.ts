/** The types of transcript-reading.ts. */
import type { Wake } from "./index.types.ts";

/** The wakes read from a transcript so far, the index of each compaction summary line among them, and why it cannot be read. */
export type FoundTranscriptLines = { wakes: Wake[]; compactionLines: number[]; failures: string[] };

/** A parsed transcript line, as far as a wake is told from it. */
export type TranscriptLine = { type?: unknown; timestamp?: unknown; isCompactSummary?: unknown; isMeta?: unknown; message?: { content?: unknown } };

/** A line that is a wake: what the user side typed, as text. */
export type WakeRecord = TranscriptLine & { message: { content: string } };
