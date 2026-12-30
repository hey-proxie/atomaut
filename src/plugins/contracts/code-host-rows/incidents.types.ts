/** Types of incidents. */

import type { ClosedIncidentRead, OpenIncidentRead, RowsRun } from "./record-shapes.types.ts";

/** The incident items: read, filed and closed. */
export interface RowsIncidents {
  openIncidentsOf(repository: string, run: RowsRun): OpenIncidentRead[] | null;
  closedIncidentsOf(repository: string, run: RowsRun): ClosedIncidentRead[] | null;
  createIncident(tracker: string, incident: { title: string; body: string }, run: RowsRun): void;
  /**
   * Comments on an incident item, then closes it. Throws when a write is refused.
   * @param tracker the tracker the incident item is in
   * @param closing the item to close
   * @param closing.number the incident item's number
   * @param closing.comment the comment left before the close
   * @param run the runner the writes are made with
   */
  closeIncident(tracker: string, closing: { number: number; comment: string }, run: RowsRun): void;
}
