import type { TranscriptEvent } from "../../../src/ticket-mode/skill-cost/transcript-events.types.ts";

/** What stood between a later review and the one before it. */
export type Since = "nothing" | "an edit" | "a shell command";

/** One later review of a past ticket: what stood before it, what the worker did after one the gate would leave out, and what it cost. */
export type Replayed = { ticket: string; nth: number; since: Since; next: string; units: number };

/** One ticket's figures: its units, those of the reviews left out, the reviews it ran and those still asked for. */
export type TicketFigures = { before: number; leftOut: number; reviews: number; asked: number };

/** A tool call in a transcript. */
export type Tool = Extract<TranscriptEvent, { kind: "tool" }>;

/** One ticket of a set. */
export type SetEntry = { ticket: string };

/** One session's units and the reviews it ran. */
export type SessionTotals = { units: number; ran: number };
