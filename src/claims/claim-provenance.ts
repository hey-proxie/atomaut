// @ts-check
/**
 * This module reads GitHub's own label events and writes no second copy of them: a second copy would be a fact nothing compares.
 */
import type { ClosedRowEvents, SinceOption } from "./claim-provenance.types.ts";
import { claimsFromEvents } from "./claim-provenance/claim-windows.ts";

/**
 * Rows taken by hand before row-claim.ts was the only route in carry no claim event, and nothing recovers them, so the check binds from this date.
 * The older rows are reported and never counted as findings; a row closed after this date that names no claimant is a hand claim that got past row-claim's guard, which is worth a person's attention.
 */
export const PROVENANCE_REQUIRED_FROM = "2026-09-09T13:00:00Z";

/**
 * Pure: the rows an audit should REPORT, out of the ones it cannot attribute. Having no claim event is not the same as needing a person:
 * a row closed NOT_PLANNED was never worked, so its missing claimant is no defect and it is left out.
 * A row with no stateReason stays reportable, since a missing field must not empty the finding.
 * @param rows the closed rows, with their events
 * @param opts the options
 * @param opts.since when given, only rows closed after this ISO time count
 */
export function reportableUnattributable(rows: ClosedRowEvents[], { since }: SinceOption = {}): ClosedRowEvents[] {
  return unattributableClosedRows(rows, { since }).filter((r) => r.stateReason !== "NOT_PLANNED");
}

/**
 * Pure: which closed rows have no claim event at all. These must be named, never skipped: a row claimed by hand leaves no event to find, so it is a real population, not a synthetic one.
 * @param rows the closed rows, with their events
 * @param opts the options
 * @param opts.since when given, only rows closed after this ISO time are returned
 */
export function unattributableClosedRows(rows: ClosedRowEvents[], { since }: SinceOption = {}): ClosedRowEvents[] {
  return rows.filter((r) => claimsFromEvents(r.events).length === 0
    && (since === undefined || r.closedAt > since));
}
