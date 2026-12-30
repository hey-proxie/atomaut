import type { Held, PutOff } from "../reports/memory-share.types.ts";
import type { Effects } from "./freshness-effects.types.ts";
import type { TranscriptRoot } from "./freshness-program/transcript-roots.types.ts";

/** Since when the ingest has been put off, and why, in words. */
export type Deferral = { since: number; reason: string };

/** How an ingest's child ended. */
export type Ingested = { error?: Error; status: number | null; signal: NodeJS.Signals | null };

/** Runs one ingest, and gives how it ended. */
export type IngestCall = () => Ingested;

/** What one run of the unit reads and does: the store, its lease and ingest, and the check's own. */
export type Run = { storePath: string; roots: TranscriptRoot[]; effects: Effects; lease: () => Promise<Held | PutOff>; ingest: IngestCall; clock?: () => number };

/** What a run has to say on its one line, and why it failed when it did. */
export type Said = { said: string; failed: string | null };
