/**
 * The types of `row-report.ts`.
 */

import type { GithubReadCounts } from "../reports/trace-row-report.types.ts";
import type { TraceEvent } from "../store.ts";

/** The window and store of an ingest of one row's report. */
export type RowIngestRead = { since: number; storePath: string; rowRepo: string; };

/** The inputs of writing the swimlanes of a number: the file, its subjects, the time and the GitHub reading. */
export type SwimlanesWrite = { out: string; subjects: SubjectEvents[]; now: number; github: GithubReadCounts; };

/** One swimlane to write: where, when, and the GitHub reading it is written with. */
export type SwimlaneFile = { path: string; now: number; github: Pick<GithubReadCounts, "calls" | "added">; };

/** The title of a subject of a number, and the events it is drawn from. */
export type SubjectEvents = { title: string; found: TraceEvent[]; };
