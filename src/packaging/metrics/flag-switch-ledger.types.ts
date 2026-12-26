import type { CanaryState } from "../../org-health/fleet-build-readings.ts";

/** A flag named by its key in the machinery registry. */
export type DeclaredFlagKey = { key: string; };

/** The reader of the flag switches a gate tick is given: the ledger it reads, or nothing. */
export type FlagSwitchReader = () => unknown;

/** A row of a tracker as the fake `gh` lists it: its title, body and labels. */
export type TrackerRow = { title: string; body: string; labels: { name: string; }[]; };

/** A list that could not be read: the message that says why. */
export type RefusedListing = { refused: string; };

/** One tracker's list of rows, or the refusal that stands for a list that could not be read. */
export type TrackerListing = TrackerRow[] | RefusedListing;

/** An order of the org-health gate: its subject, the session it goes to, its prompt, and the cause it is keyed on. */
export type GateOrder = { subject: string; session: string; prompt: string; causeKey: string; };

/** The inputs of the canary ledger: the canary state, the open rows read, and the hours since the flag's merge. */
export type CanaryLedgerOptions = { state?: CanaryState | { unknown: string; }; openRows?: TrackerRow[] | null; hours?: number | null; };
