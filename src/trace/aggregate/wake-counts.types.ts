import type { TraceEvent } from "../store.ts";
import type { PullRequest, RowReading } from "../../readings/wakes-per-row.ts";
import type { MergedRow } from "./index.types.ts";
import type { Keys } from "./pull-keys.types.ts";

/** One row whose wake count the store and wakes-per-row set against each other, with the reason they differ. */
export type WakeDifference = { row: number; store: number; wakesPerRow: number | null; reason: string; };

/** What `compareWakes` reads: the merged rows, wakes-per-row's readings, the store's counts, the claim times, and when the store's transcripts start. */
export type WakeComparisonInput = { merged: MergedRow[]; readings: RowReading[] | null; wakeCounts: Map<number, number>; claims: Map<number, number>; heldFrom: number | null; };

/** What `wakeDifferences` reads for one row. */
export type WakeDifferenceInput = { readings: RowReading[]; wakeCounts: Map<number, number>; claims: Map<number, number>; heldFrom: number | null; };

/** What is known of a row's two counts, which `whyDifferent` explains. */
export type WhyDifferentFacts = { reading: RowReading | undefined; claimedAt: number | null; heldFrom: number | null; store: number; };

/** What `storeWakeCounts` reads: the store's events, the repository's keys, and its pull requests. */
export type StoreWakeCountsInput = { events: TraceEvent[]; keys: Keys; pulls: PullRequest[]; };

/** A pull request's open-to-merge window, in milliseconds. */
export type ReviewWindow = { from: number; to: number; };
