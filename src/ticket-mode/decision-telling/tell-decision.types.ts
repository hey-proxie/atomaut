import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { TicketRead } from "../ticket-source/ticket-read.types.ts";

/** What became of telling a ticket's live session of a new Decision: it was typed the line, the ticket has no live run, or its run was not told, and why. */
export type DecisionSession = Readonly<{ kind: "told" }> | Readonly<{ kind: "no-live-run" | "not-told"; why: string }>;

/** A run the board may tell, at work with the text its agent was last given. */
export type GivenRun = Readonly<{ entry: Entry; before: TicketRead }>;

/** The text a line tells a run of, and what records that the line was sent. */
export type LineTelling = Readonly<{ read: TicketRead; onSent: () => void }>;

/** A run whose agent was just told of the ticket's text `read`. */
export type TypedRead = GivenRun & Readonly<{ read: TicketRead }>;

/** A run as a pass watches it: its herdr name, and the names resumed this pass. */
export type PassRun = Readonly<{ name: string; resumed: ReadonlySet<string> }>;
