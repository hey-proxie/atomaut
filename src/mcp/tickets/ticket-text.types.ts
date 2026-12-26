import type { TextComments, TicketTextRead } from "../../ticket-mode/board-routes/tracker-read-route.types.ts";

/** A description split into its Decisions sections, in the order it holds them (newest last), and the rest of it. */
export type DescriptionParts = Readonly<{ decisions: readonly string[]; rest: string }>;

/** What the concise text is made of: the run's lines (or the tracker's, for a ticket with no run), the ticket's text, and the time its comments are aged from. */
export type Concise = Readonly<{ head: readonly string[]; read: TicketTextRead; now: number }>;

/** A run of a description's lines: a Decisions section whole, or one other line, and the index past it. */
export type Part = Readonly<{ text: string; decision: boolean; end: number }>;

/** Some lines of the answer, and whether anything was left out or cut to make them. */
export type Block = Readonly<{ lines: readonly string[]; cut: boolean }>;

/** The comments of a ticket's text, with whether they are all of them. */
export type CommentsRecord = Readonly<{ comments: TextComments["items"] | null; complete: boolean | null }>;

/** What the detail of a ticket's read is parsed to: the run, the ticket's description and key, its comments and whether they are complete. */
export type TicketDetailRecord = { run: unknown; ticket: { description: string; key: string }; comments: unknown[]; complete: boolean };

/** A ticket's text as a read that was cut answers it: the description, the comments kept and the count of those left out. */
export type TruncatedTicketRecord = { ticket: { description: string }; comments: { body: string }[]; omitted: { comments: { dropped: number; get: string } } };
