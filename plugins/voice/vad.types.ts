import type { Segment } from "./utterance.types.ts";

/** How a frame is fed: whether it is over a playing reply, which raises both thresholds, and the silence that ends the utterance it begins. */
export type FeedOptions = Readonly<{ overPlayback?: boolean; endSilenceMs?: number }>;

/** How many copies of a frame a test feeds, with the options of the feed. */
export type FrameCopies = Readonly<{ count: number; overPlayback?: boolean; endSilenceMs?: number }>;

/** The utterance being heard, so far: its segment (null until one is cut), how long it has been silent at its end, and the mark that reads it. */
export type HeardSoFar = Readonly<{ segment: Segment | null; silentMs: number; mark: object }>;

/** A reading of the utterance being heard, which `finishIf` checks: the utterance it read, and how long it had been voiced then. */
export type ReadMark = { heard: unknown; voicedMs: number };

/** How long the utterance being heard has been voiced, and whether it began over a playing reply. */
export type HeardUtterance = Readonly<{ voicedMs: number; overPlayback: boolean }>;

/** How an utterance begins: whether it began over a playing reply, and the silence that ends it. */
export type BeginOptions = Readonly<{ overPlayback: boolean; endSilenceMs: number }>;
