/**
 * The types of `report-reading.ts`: what a report asks its reading of the store for.
 */
import type { PullRequest } from "../../readings/wakes-per-row.ts";
import type { countingGh } from "../github-reads/github-events.ts";
import type { GithubReadRun } from "../github-reads/trace-github-reading.types.ts";
import type { TraceEvent } from "../store.ts";
import type { TraceIndex } from "../store/trace-index.types.ts";
import type { TimeWindow } from "./map.types.ts";

/** What a report's events are chosen by, once GitHub is read: the merged pull requests, the repository of the rows and the window. */
export type SelectionContext = { pulls: PullRequest[]; rowRepo: string; window: TimeWindow; };

/** The events a report prints from, asked of the store's index. */
export type ReportSelection = (index: TraceIndex, context: SelectionContext) => TraceEvent[];

/** The reading of GitHub for a report, and the events it prints from. */
export type SourcesStoreRead = Omit<GithubReadRun, "index"> & { storePath: string; select: ReportSelection; };

/** One row's report: the rows and pull requests, the reader of GitHub, the store, and whether the text is printed, whose footer counts the whole store. */
export type RowStoreRead = { storePath: string; rows: number[]; prs: number[]; rowRepo: string; gh: ReturnType<typeof countingGh>; isText: boolean; };
