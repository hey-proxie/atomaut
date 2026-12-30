import type { Episode } from "../episode-record.types.ts";
import type { Effects } from "../freshness-effects.types.ts";
import type { Freshness } from "../freshness-reading.types.ts";
import type { Deferral } from "../freshness-run.types.ts";
import type { TranscriptRoot } from "./transcript-roots.types.ts";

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
