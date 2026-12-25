/** The store's count of each row's wakes, set against wakes-per-row's count, and the reason each count that differs is different. */
import type { TraceEvent } from "../store.ts";
import { type PullRequest, reviewerTarget, type RowReading } from "../../readings/wakes-per-row.ts";
import { subjectsOfEvent } from "./pull-keys.ts";
import type { Keys } from "./pull-keys.types.ts";
import type { MergedRow } from "./index.types.ts";

export type WakeDifference = { row: number; store: number; wakesPerRow: number | null; reason: string; };

export function compareWakes({ merged, readings, wakeCounts, claims, heldFrom }: {
        merged: MergedRow[]; readings: RowReading[] | null; wakeCounts: Map<number, number>; claims: Map<number, number>;
        heldFrom: number | null;
    }) {
  if (readings === null) return null;
  const differ = merged.flatMap(({ row }) => wakeDifferences(row, { readings, wakeCounts, claims, heldFrom }));
  return { rows: merged.length, agree: merged.length - differ.length, differ };
}

function wakeDifferences(row: number, { readings, wakeCounts, claims, heldFrom }: { readings: RowReading[]; wakeCounts: Map<number, number>; claims: Map<number, number>; heldFrom: number | null; }): WakeDifference[] {
  const reading = readings.find((candidate) => candidate.row === row);
  const store = wakeCounts.get(row) ?? 0;
  if (reading?.measured && reading.wakes === store) return [];
  return [{ row, store, wakesPerRow: reading?.measured ? reading.wakes : null, reason: whyDifferent({ reading, claimedAt: claims.get(row) ?? null, heldFrom, store }) }];
}

/**
 * Why the store's count of a row's wakes and wakes-per-row's differ, from what is known of the two: a row wakes-per-row could not measure, a row claimed before the store's
 * ingest window (its first transcripts are not here), else UNEXPLAINED, which is printed as such and counted.
 * @param facts what is known of the row's two counts
 * @param facts.reading wakes-per-row's reading of the row, if it has one
 * @param facts.claimedAt the time the row was first claimed, or `null`
 * @param facts.heldFrom the time the store's transcripts start, or `null` when unknown
 * @param facts.store the store's count of the row's wakes
 */
function whyDifferent({ reading, claimedAt, heldFrom, store }: { reading: RowReading | undefined; claimedAt: number | null; heldFrom: number | null; store: number; }) {
  if (!reading) return "wakes-per-row has no reading for this row (it is not among the rows merged in its window)";
  if (!reading.measured) return `wakes-per-row has it UNMEASURED (${reading.unmeasured})`;
  if (heldFrom !== null && claimedAt !== null && claimedAt < heldFrom) return `the store starts at its ingest window (${new Date(heldFrom).toISOString()}), after the row was claimed`;
  return `UNEXPLAINED: the store holds ${store} wakes and wakes-per-row ${reading.wakes}`;
}

/**
 * How many wakes of each row's own worker and reviewer sessions the store holds, by wakes-per-row's placement rule (a reviewer's wake counts only inside its pull request's
 * open-to-merge window). The standing leads' wakes naming the row are the store's alone and are not in this count.
 * @param input the store's events, the repository's keys and its pull requests
 * @param input.events the store's events
 * @param input.keys the repository and rows the events name
 * @param input.pulls the pull requests, with their open and merge times
 */
export function storeWakeCounts({ events, keys, pulls }: { events: TraceEvent[]; keys: Keys; pulls: PullRequest[]; }): Map<number, number> {
  const windows = new Map(pulls.map((pull) => [`${pull.repo}#${pull.number}`, { from: Date.parse(pull.createdAt), to: Date.parse(pull.mergedAt) }]));
  const counts: Map<number, number> = new Map();
  for (const wake of events.filter((event) => event.kind === "wake" && /^(worker|reviewer)-/.test(event.session))) {
    if (isOutsideReviewWindow(wake, windows, keys.rowRepo)) continue;
    for (const row of subjectsOfEvent(wake, keys).rows) counts.set(row, (counts.get(row) ?? 0) + 1);
  }
  return counts;
}

function isOutsideReviewWindow(wake: TraceEvent, windows: Map<string, { from: number; to: number; }>, rowRepo: string): boolean {
  const target = reviewerTarget(wake.session, rowRepo);
  if (!target) return false;
  const inside = windows.get(`${target.repo}#${target.number}`);
  return !(inside && wake.at >= inside.from && wake.at <= inside.to);
}
