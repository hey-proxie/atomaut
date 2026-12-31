import type { Ticket } from "../../src/plugins/contracts/tracker-records.types.ts";
import type { SessionAnswer } from "../../src/ticket-mode/auto-answers/past-cases.types.ts";
import type { Kind } from "../../src/ticket-mode/decisions/auto-answer-replay.types.ts";

/** What the sources of one past question are built from: the ticket, the day it was asked, and the repository asked about, when one is known. */
export type SourcesAsked = Readonly<{ key: string; day: string; repository?: string }>;

/** One question left out of the set, and why. */
export type LeftOut = Readonly<{ ticket: string; kind: Kind; why: string }>;

/** The session's answers as `tickets/session-answers.json` holds them. */
export type SessionFile = Readonly<{ answers: readonly SessionAnswer[] }>;

/** A ticket and its parent, as they stood when a question was asked. */
export type TicketsThen = Readonly<{ ticket: Ticket; parent: Ticket | null }>;
