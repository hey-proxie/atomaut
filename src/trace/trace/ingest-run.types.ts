/**
 * The types of `ingest-run.ts`.
 */

import type { LedgerEntry } from "../../readings/wakes-per-row.ts";
import type { IngestState } from "../ingest/ingest-state.types.ts";
import type { TraceIndex } from "../store/trace-index.types.ts";

/** The inputs of an ingest run over the transcripts, the ledgers and the logs. */
export type IngestTranscriptsRun = { root: string; codexRoot: string | null; since: number; ledger: LedgerEntry[]; rowRepo: string; storePath: string; ghLedgers?: string[]; deferralLogs?: string[]; promptLogs?: string[]; servedLogs?: string[]; now?: number; light?: boolean; };

/** Everything an ingest run is bound by, once its defaults are set. */
export type IngestBound = Readonly<{ root: string; codexRoot: string | null; since: number; ledger: LedgerEntry[]; rowRepo: string; storePath: string; ghLedgers: string[]; deferralLogs: string[]; promptLogs: string[]; servedLogs: string[]; now: number; light: boolean; index: TraceIndex; }>;

/** The inputs of the ledgers' part of an ingest run: the bound, whether the hour has passed, the state the transcripts left, and whether this is a light run. */
export type LedgerReadRun = { bound: IngestBound; hourly: boolean; afterTranscripts: IngestState; lightRun: boolean; };

/** The inputs of the ingest of a host's home: the window, the store and the repository of the rows. */
export type HomeIngestRead = { since: number; storePath: string; rowRepo: string; light?: boolean; };
