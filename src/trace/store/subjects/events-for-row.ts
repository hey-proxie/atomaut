/**
 * The events about a row or a pull request, picked from the store's.
 */
import type { TraceEvent } from "../event-types.ts";
import type { RowsAndPrs } from "./events-for-row.types.ts";

/**
 * The events about a subject: those of its rows, and of its pull requests (the ones that close the rows, and the one asked about when it IS a pull request).
 * @param events the events to choose from
 * @param subject the rows and pull requests asked about
 * @param subject.rows the rows asked about
 * @param subject.prs the pull requests asked about
 * @returns the events about the subject, in time order
 */
export function eventsForRow(events: TraceEvent[], { rows, prs }: RowsAndPrs): TraceEvent[] {
  const wantedRows = new Set(rows);
  const wantedPulls = new Set(prs);
  const isAbout = (event: TraceEvent) => (event.row !== null && wantedRows.has(event.row)) || (event.pr !== null && event.repo === null && wantedPulls.has(event.pr))
    || [...(event.rows ?? []), ...(event.touchedRows ?? [])].some((row) => wantedRows.has(row)) || [...(event.prs ?? []), ...(event.touchedPrs ?? [])].some((pr) => wantedPulls.has(pr));
  return events.filter(isAbout)
    .toSorted((a, b) => a.at - b.at || (a.seq ?? 0) - (b.seq ?? 0) || a.id.localeCompare(b.id));
}
