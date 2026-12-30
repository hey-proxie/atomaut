/**
 * The types of `report-sources.ts`.
 */

import type { ReportSelection } from "../reports/report-reading.types.ts";

/** The inputs of the sources a report reads: the window, the store, the call budget, where the budget line goes, and the events wanted. */
export type ReportSourcesRead = { since: number; storePath: string; budget: number; log: (line: string) => void; select: ReportSelection; };

/** The inputs of the ingest a report begins with: the window, the store, the repository of the rows and the cache. */
export type WindowIngestRead = { since: number; storePath: string; rowRepo: string; cache: string; now: number; };
