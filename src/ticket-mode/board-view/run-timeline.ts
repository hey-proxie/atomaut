// @ts-check

/**
 * The rebuilt events are never written to the queue file, so every stored event is one that was recorded. This file stays in `board-view/`, since the page runs only what that folder holds.
 */
import type { RunEvent } from "../queue/run-log.types.ts";
import { pullsOf, type ViewEntry } from "./view-types-and-filters.ts";

/** An event of a run's timeline: one the board recorded, or, marked `rebuilt`, one its entry's times rebuild. */
export type TimelineEvent = RunEvent & Readonly<{ rebuilt?: true }>;

/**
 * The timeline of `entry`: its `logged` events when it has any, and otherwise those its own fields rebuild, oldest first. Queued at `queuedAt`; started at `startedAt`; finished at `finishedAt`, with the kind of
 * its outcome and its reason; merged for each of its pull requests that merged, at `finishedAt`, the nearest time the entry holds; and published at the time it was. A field the entry lacks gives no event. PURE.
 * @param entry the run's board entry
 * @param logged the events the board recorded for the run
 */
export function runTimeline(entry: ViewEntry, logged: readonly RunEvent[]): readonly TimelineEvent[] {
  if (logged.length > 0) return logged;
  const rebuilt: TimelineEvent[] = [
    ...queuedEvent(entry),
    ...startedEvent(entry),
    ...finishedEvent(entry),
    ...mergedEvent(entry),
    ...publishedEvent(entry),
  ].map((event) => ({ ...event, rebuilt: true as const }));
  return rebuilt.sort((a, b) => a.at - b.at);
}

/**
 * The queued event the entry's `queuedAt` rebuilds, or none when it lacks the time. PURE.
 * @param entry the run's board entry
 * @returns the event, or an empty list
 */
function queuedEvent(entry: ViewEntry): TimelineEvent[] {
  const { queuedAt } = entry;
  const choice = entry.plan ?? entry;
  return queuedAt === undefined ? [] : [{ at: queuedAt, kind: "queued" as const, model: choice.model ?? "", effort: choice.effort ?? "", planFirst: entry.plan !== undefined || entry.planned === true }];
}

/**
 * The started event the entry's `startedAt` rebuilds, or none when it lacks the time. PURE.
 * @param entry the run's board entry
 * @returns the event, or an empty list
 */
function startedEvent(entry: ViewEntry): TimelineEvent[] {
  const { startedAt } = entry;
  return startedAt === undefined ? [] : [{ at: startedAt, kind: "started" as const, model: entry.model ?? "", effort: entry.effort ?? "", instance: entry.worker?.instance ?? null }];
}

/**
 * The finished event the entry's `finishedAt` and outcome rebuild, or none when it lacks either. PURE.
 * @param entry the run's board entry
 * @returns the event, or an empty list
 */
function finishedEvent(entry: ViewEntry): TimelineEvent[] {
  const { finishedAt, outcome } = entry;
  return finishedAt === undefined || outcome === undefined ? [] : [{ at: finishedAt, kind: "finished" as const, outcome: outcome.kind, ...(outcome.reason === undefined ? {} : { reason: outcome.reason }) }];
}

/**
 * One merged event per pull request of the entry that merged, each at `finishedAt`, or none when it lacks the time. PURE.
 * @param entry the run's board entry
 * @returns the events, or an empty list
 */
function mergedEvent(entry: ViewEntry): TimelineEvent[] {
  const { finishedAt } = entry;
  if (finishedAt === undefined) return [];
  const merged = pullsOf(entry).filter(({ url }) => entry.pullStates?.[url] === "merged");
  return merged.map(({ url }) => ({ at: finishedAt, kind: "merged" as const, url }));
}

/**
 * The published event the entry's `published` rebuilds, or none when it lacks the time. PURE.
 * @param entry the run's board entry
 * @returns the event, or an empty list
 */
function publishedEvent(entry: ViewEntry): TimelineEvent[] {
  const { published } = entry;
  return published?.at === undefined ? [] : [{ at: published.at, kind: "published" as const, link: published.link }];
}
