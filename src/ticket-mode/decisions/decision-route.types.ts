import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { Offering } from "../../plugins/has-features.types.ts";
import type { DecisionSession } from "../decision-telling/tell-decision.types.ts";

/** What the route reads and writes the ticket through, and the clock its entry is dated by: `landed` is told of the ticket as the tracker shows it with the decision, for a caller that keeps a copy (HEY-207); `wait` is the pause before a read-back that lacks the entry is made again. */
export type DecisionDependencies = Readonly<{ source: TicketSource; now: () => number; landed?: (ticket: Ticket) => void; wait?: () => Promise<void>; recorded?: DecisionRecorder }>;

/** {@link DecisionDependencies} whose tracker can edit a ticket's text. */
export type EditingDependencies = DecisionDependencies & Readonly<{ source: Offering<TicketSource, "updateTicketText"> }>;

/** Told of the text of an entry the board wrote for the record alone, and the key of its ticket (HEY-406). */
export type DecisionRecorder = (key: string, text: string) => void;

/** The ticket as the tracker reads it fresh, or null when it has none. */
export type FreshTicket = Awaited<ReturnType<TicketSource["read"]>>;

/** What the route answers: whether the entry was added (false when it is already the ticket's latest), and the heading it stands under. */
export type DecisionWritten = Readonly<{ key: string; added: boolean; heading: string }>;

/** What the decision route answers: the entry written, and what became of telling the ticket's live session (HEY-629), absent on a board that tells none. */
export type DecisionAnswered = DecisionWritten & Readonly<{ session?: DecisionSession }>;

/** A decision to record. `recordOnly` is one the board writes for the record alone (HEY-406): only its own routes set it, never a request's body, and `recorded` is told of its text. */
export type GivenDecision = Readonly<{ text: string; who?: string; recordOnly?: true }>;

/** A decision as an entry is written: its text, whom it is from, and the day it was made. */
export type DecisionEntry = Readonly<{ text: string; who: string; date: string }>;

/** A ticket read fresh from the tracker: the ticket, or the message of the read that threw. */
export type FreshRead = { ticket: FreshTicket } | { error: string };

/** A change to a ticket's description: the description before it and after it. */
export type DescriptionChange = Readonly<{ before: string; after: string }>;

/** What is recorded for a ticket read fresh: the route's dependencies, the ticket's key, the decision and the fresh ticket. */
export type RecordingInput = Readonly<{ dependencies: EditingDependencies; key: string; given: GivenDecision; fresh: NonNullable<FreshTicket> }>;

/** A test's gate on a read the test holds open until it opens it. */
export type ViewerGate = { open?: () => void };

/** The ways a test's tracker loses a write: how many reads after it still show the text from before, and whether the reads after it throw. */
export type LosingWrites = Readonly<{ lagging?: number; failing?: boolean }>;

/** What a test's tracker is given in place of the fake's methods. */
export type OverTracker = Readonly<{ source?: Partial<TicketSource> }>;
