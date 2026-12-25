/**
 * The shapes the classification of a stretch of time returns.
 */
import type { Span, Wait } from "./index.types.ts";

/** A stretch classified into working time, the waits that claim the rest of it, and the time nothing explains. */
export type ClassifiedSpan = { workingMs: number; waits: Wait[]; unexplainedMs: number; };

/** The waits claimed from a stretch, and the part of it that no source claims. */
export type ClaimedWaits = { waits: Wait[]; rest: Span[]; };
