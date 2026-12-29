import type { LabelEvent } from "../../claims/claim-provenance.types.ts";
/** A row of the report's fixture: its state, and the labels and close date it carries when it has them. */
export type FixtureRow = { state: "OPEN" | "CLOSED"; labels?: string[]; closedAt?: string };

/** A label event the fixture records on an issue: the label and when it was applied or removed. */
export type LabelEventAt = { label: string; at: string };

/** A label event as the report reads it back: its kind and its label, and when it happened. */
export type IssueLabelEvent = LabelEvent;
