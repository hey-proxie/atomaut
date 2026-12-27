import type { PullRequest, RowRef, TrackerRef, Instance, LedgerEntry, Transcript } from "../wakes-per-row/index.types.ts";

/** A window of merge times, from its start to its end, in milliseconds. */
export type RowWindow = { from: number; to: number; };
/** One row's merged state while the pull requests are read: its number, tracker, repository, the pull requests that closed it, and when they opened and merged. */
export type MergedRowState = { row: number; key?: string; repo: string; pulls: number[]; firstOpenedAt: number; lastOpenedAt: number; mergedAt: number; };
/** The inputs of recording one pull request's merged state for a row it closes. */
export type MergedRowOfInput = { key: string; row: number; pull: PullRequest; openedAt: number; mergedAt: number; };
/** A later merge of a row already known: the pull request's repository, number, opening and merge times. */
export type PullMerge = { repo: string; number: number; openedAt: number; mergedAt: number; };
/** One ended cycle as the org records it: its role, when it ended, and the rows it worked. */
export type EndedCycle = { role: string; at: number; rows?: RowRef[]; row?: RowRef; };
/** A parsed cycle line. */
export type ParsedCycle = { parsed: EndedCycle; };
/** The instances read and how many lines could not be read. */
export type InstancesRead = { instances: Instance[], skipped: number };
/** A live instance as the org records it in its state file: when it was spawned and the rows it works. */
export type LiveInstance = { spawnedAt: number, rows: RowRef[] };
/** The inputs of the measurement: the window, the pull requests, the transcripts, the ledger, the instances and the claims. */
export type MeasureInput = {
  window: RowWindow; pulls: PullRequest[]; transcripts: Transcript[]; ledger: LedgerEntry[]; instances: Instance[];
  claimedAt: Map<RowRef, number | null>; rowRepo: string; trackers?: TrackerRef[];
};
