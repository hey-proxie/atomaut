/** Each event is worded from its own fields, never from an example line on a board: the examples only illustrate the wording. */
import { runTimeline } from "../../../src/ticket-mode/board-view/run-view/run-timeline.ts";
import type { TimelineEvent } from "../../../src/ticket-mode/board-view/run-view/run-timeline.types.ts";
import type { RunEvent } from "../../../src/ticket-mode/queue/run-log.ts";
import type { RunEntry } from "../runs/index.types.ts";
import type { Context, TimelineRow } from "./run-timeline-model.types.ts";
import { endedRow } from "./run-timeline-model/ended-rows.ts";
import { heldRow } from "./run-timeline-model/held-row.ts";
import { personRow } from "./run-timeline-model/person-rows.ts";
import { processRow } from "./run-timeline-model/process-row.ts";
import { queuedRow } from "./run-timeline-model/queue-rows.ts";
import { agoOf } from "./run-timeline-model/row-words.ts";
import { scopedRow } from "./run-timeline-model/scoped-row.ts";
import { stateRow } from "./run-timeline-model/state-rows.ts";
import { verdictRow } from "./run-timeline-model/verdict-rows.ts";

/**
 * The Timeline of a run, from its `log`: the events `runTimeline` gives, newest first, each as a row. The events are the backend's, from the log the board recorded or what the run's own times rebuild, and a reason is the backend's own first line. A run still going has its newest event, when that is "Started", in amber, as the running board draws it; once anything else has happened it is grey. The ticket the tracker canceled ends the run's newest finish in the words of the Cancelled board, and a run that ended asking a person is "Handed back to a person", as the Handed back board says it. A run with no event
 * (a log that was never recorded and times that rebuild nothing) has no Timeline. PURE.
 * @param entry the run whose Timeline is drawn
 * @param log the run's events, as its full read sends them
 * @param now the time now, in milliseconds
 */
export function timelineOf(entry: RunEntry, log: readonly RunEvent[], now: number): readonly TimelineRow[] {
  const events = runTimeline(entry, log);
  const startedAt = events.find((event) => event.kind === "started")?.at ?? entry.startedAt;
  const isCanceled = entry.trackerState === "canceled" || entry.trackerState === "duplicate";
  const newestAt = newestRunStepAt(events);
  return events.map((event, index) => rowOf(event, { now, startedAt, newest: index === newestAt, going: entry.phase !== "finished", canceled: isCanceled, planned: entry.planned === true })).toReversed();
}

/** Where the newest of the `events` that the run itself went through is. A held decision and the end of a ticket request are notes about the run, so the event before them stays the newest. PURE. */
const newestRunStepAt = (events: readonly TimelineEvent[]): number => events.findLastIndex((event) => event.kind !== "decision-held" && event.kind !== "request-ended");

/**
 * The row of one event.
 * @param event the event to word
 * @param rowContext what the row is worded against
 * @param rowContext.now the time now, in milliseconds
 * @param rowContext.startedAt when the run began, when the events say
 * @param rowContext.newest whether the event is the run's newest
 * @param rowContext.going whether the run is still going
 * @param rowContext.canceled whether the ticket's tracker state is canceled
 * @param rowContext.planned whether the run's plan is the unattended one
 */
function rowOf(event: TimelineEvent, { now, startedAt, newest, going, canceled, planned }: Context): TimelineRow {
  const ago = agoOf(event.at, now);
  const note = event.rebuilt === true ? "from the run's times" : null;
  return queuedRow(event, ago, note) ?? verdictRow(event, ago, note) ?? personRow(event, ago) ?? stateRow(event, ago, note) ?? heldRow(event, ago, note) ?? processRow(event, ago) ?? endedRow(event, ago) ?? scopedRow(event, { now, startedAt, newest, going, canceled, planned });
}
