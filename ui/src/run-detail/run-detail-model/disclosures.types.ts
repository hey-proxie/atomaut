import type { DiffLine } from "../../../../src/ticket-mode/board-view/run-view/ticket-change.types.ts";

/** The ticket text a run's planner or live worker was told changed: the board's line and the description as a line diff. */
export type TicketChange = Readonly<{ summary: string; heading: string; lines: readonly DiffLine[] }>;

/** The worker's proposed edit to its ticket: why, then the text the ticket has now beside the title and description it would have. */
export type Proposal = Readonly<{ summary: string; now: string; proposed: string }>;

/** What a run says beside its callout, each only when it has something to say. */
export type Disclosures = Readonly<{
  changed: TicketChange | null;
  learns: readonly Readonly<{ text: string; url: string }>[];
  proposal: Proposal | null;
  /** Every line the Runs row clamps to two, whole: the full text of the row's note. */
  noted: readonly string[];
}>;
