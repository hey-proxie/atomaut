import type { TranscriptRecord } from "../ticket-mode/outcomes/jsonl-records.types.ts";
import type { Episode } from "./freshness/episode-record.types.ts";
import type { Freshness } from "./freshness/freshness-reading.types.ts";
import type { Deferral } from "./freshness/freshness-run.types.ts";
import type { LogLine } from "./index.types.ts";

/** A directory of transcripts, read `depth` directories down; an optional one that is absent holds none. */
export type TranscriptRoot = { dir: string; depth: number; optional?: boolean };

/** Each effect may be async and may throw; a refusal is the effect's own to name. */
export type Effects = { comment: (body: string) => void | Promise<void>; order: (text: string) => void | Promise<void>; log: LogLine };

/** The inputs of one check of the ingest: the store, the time, the transcript roots, what the incident does, and the deferral when the ingest was put off. */
export type CheckInput = { storePath: string; now: number; roots: TranscriptRoot[]; effects: Effects; deferral?: Deferral; };

/** The result of one check: the reading, the episode it leaves, and the effects sent this run. */
export type CheckResult = { reading: Freshness; episode: Episode; raised: string[]; };

/** The inputs of one ingest followed by its check; `clock` is read before the ingest, and defaults to the wall clock. */
export type IngestThenCheckInput<Ingested> = { storePath: string; roots: TranscriptRoot[]; effects: Effects; ingest: () => Ingested; clock?: () => number; };

/** The reading of one ingest followed by its check, with what the ingest returned. */
export type IngestThenCheckResult<Ingested> = { reading: Freshness; raised: string[]; ingested: Ingested; };

/** The inputs of the incident's two effects on a stale store. */
export type IncidentEffectsInput = { reading: Freshness; episode: Episode; since: number; deferral?: Deferral; effects: Effects; };

/** Which of the incident's two effects have landed, and which of them this run sent. */
export type IncidentEffectsResult = { commented: boolean; ordered: boolean; raised: string[]; };

/** The inputs of a reading of the store's freshness. */
export type StoreFreshnessInput = { storePath: string; now: number; roots: TranscriptRoot[]; };

/** The inputs of the messages owed a turn: the transcript roots, and the time of the reading. */
export type OwedTurnsInput = { roots: TranscriptRoot[]; now: number; };

/** The inputs of whether a session is working. */
export type SessionsWorkingInput = { roots: TranscriptRoot[]; now: number; windowMs?: number; };

/** A chunk of the store read from its end: where the chunk before it stops, the head of the line it began in the middle of, and its whole lines. */
export type Chunk = { end: number; carry: Buffer; lines: string[] };

/** A split of a chunk's bytes: the head of its first line, and its whole lines. */
export type SplitLines = { carry: Buffer; lines: string[] };

/** A parsed record of a transcript, with the time it was written. */
export type TimedRecord = { at: number; record: TranscriptRecord };

/** What a tail read takes: the time a record may be at most, and which records it wants. */
export type Wanted = { by: number; wanted: (record: TranscriptRecord) => boolean };

/** A turn of the store: its time, and the transcript it was built from (absent for a turn that has none). */
export type StoredTurn = { at: number; transcript?: string };
