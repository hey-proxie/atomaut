import type { PullRequest, RowRef, TrackerRef, UnreadClaims, Instance, LedgerEntry, Transcript } from "../wakes-per-row/wakes-types.ts";

/** A window of merge times, from its start to its end, in milliseconds. */
export type RowWindow = { from: number; to: number; };
/** One row's merged state while the pull requests are read: its number, tracker, repository, the pull requests that closed it, and when they opened and merged. */
export type MergedRowState = { row: number; key?: string; repo: string; pulls: number[]; firstOpenedAt: number; lastOpenedAt: number; mergedAt: number; };
/** The inputs of recording one pull request's merged state for a row it closes. */
export type MergedRowOfInput = { key: string; row: number; pull: PullRequest; openedAt: number; mergedAt: number; };
/** A later merge of a row already known: the pull request's repository, number, opening and merge times. */
export type PullMerge = { repo: string; number: number; openedAt: number; mergedAt: number; };
/** A row a claim is read for: its number, and the tracker key when it is not the project's own. */
export type ClaimEntry = { row: number; key?: string; };
/** Reads one row's claim time from its tracker's repository. */
export type ClaimReader = (row: number, repository: string) => number | null;
/** The claim times of the merged rows, and the trackers whose claim records could not be read. */
export type ClaimsRead = { claimedAt: Map<RowRef, number | null>; unreadClaims: UnreadClaims[]; };
/** The inputs of reading one row's claim time into the state of the read. */
export type ReadClaimOfInput = { entry: ClaimEntry; trackers: TrackerRef[]; read: ClaimReader; claimedAt: Map<RowRef, number | null>; unread: Map<string, UnreadClaims>; };
/** The inputs of reading one tracker's claim for one row into the state of the read. */
export type ReadTrackerClaimInput = { entry: ClaimEntry; tracker: TrackerRef; read: ClaimReader; claimedAt: Map<RowRef, number | null>; unread: Map<string, UnreadClaims>; };
/** The inputs of measuring the window: the pull requests, the trackers and the paths the reads come from. */
export type ReadAndMeasureInput = { window: RowWindow; pulls: PullRequest[]; trackers: TrackerRef[]; rowRepo: string; cache: string; };
/** One ended cycle as the org records it: its role, when it ended, and the rows it worked. */
export type EndedCycle = { role: string; at: number; rows?: RowRef[]; row?: RowRef; };
/** A parsed cycle line. */
export type ParsedCycle = { parsed: EndedCycle; };
/** The instances read and how many lines could not be read. */
export type InstancesRead = { instances: Instance[], skipped: number };
/** A live instance as the org records it in its state file: when it was spawned and the rows it works. */
export type LiveInstance = { spawnedAt: number, rows: RowRef[] };
/** Runs one `gh api` call and answers its parsed JSON. */
export type GhJsonReader = (arguments_: string[]) => any;
/** The inputs of the measurement: the window, the pull requests, the transcripts, the ledger, the instances and the claims. */
export type MeasureInput = {
  window: RowWindow; pulls: PullRequest[]; transcripts: Transcript[]; ledger: LedgerEntry[]; instances: Instance[];
  claimedAt: Map<RowRef, number | null>; rowRepo: string; trackers?: TrackerRef[]; unreadClaims?: UnreadClaims[]; codexRollouts?: number; unreadInstances?: number;
};
