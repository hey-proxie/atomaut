import type { CanaryState } from "../../org-health/fleet-build-readings.ts";

/** A flag named by its key in the machinery registry. */
export type DeclaredFlagKey = { key: string; };

/** A row of a tracker as the fake `gh` lists it: its title, body and labels. */
export type TrackerRow = { title: string; body: string; labels: { name: string; }[]; };

/** A list that could not be read: the message that says why. */
export type RefusedListing = { refused: string; };

/** One tracker's list of rows, or the refusal that stands for a list that could not be read. */
export type TrackerListing = TrackerRow[] | RefusedListing;

/** The inputs of the canary ledger: the canary state, the open rows read, and the hours since the flag's merge. */
export type CanaryLedgerOptions = { state?: CanaryState | { unknown: string; }; openRows: TrackerRow[] | null; hours: number | null; };
