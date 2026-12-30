/** A tracker row known only by its issue number. */
export type NumberedRow = { number: number };

/** The rows that disagree between the out-of-release label and the milestone: the label alone, and the milestone alone. */
export type DriftRows = { labelOnly: number[]; milestoneOnly: number[]; };

/** The two reads of the out-of-release rows, with how many rows each one holds, and the rows that disagree between them. */
export type ReleaseDriftRead = DriftRows & { labelledCount: number; milestonedCount: number; };
