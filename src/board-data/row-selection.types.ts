/** A row as the label rules read it: its label names in one of the two shapes a listing gives. */
export type LabelledRow = { labelNames?: string[]; labels?: { name: string }[] };

/** A labelled row with the milestone it sits on, when it sits on one. */
export type MilestonedRow = LabelledRow & { milestone?: unknown };
