import type { Source } from "../src/ticket-mode/decisions/auto-answer.types.ts";
import type { Kind } from "../src/ticket-mode/decisions/auto-answer-replay.types.ts";
import type { Ticket } from "../src/ticket-mode/ticket-source/source.ts";
import type { SessionAnswer } from "../src/ticket-mode/auto-answers/past-cases.types.ts";

/** A past question as it is looked for in the record: its ticket, its words, the person's answer, the day and the time it was asked. */
export type PastQuestion = Readonly<{ key: string; question: string; answer: string; day: string; askedAt: string }>;

/** What the sources of one past question are built from: the ticket, the day it was asked, and the repository asked about, when one is known. */
export type SourcesAsked = Readonly<{ key: string; day: string; repository?: string }>;

/** A past question's ticket and sources as they stood, or why it is left out. */
export type SourcesThen = Readonly<{ description: string; sources: readonly Source[] }> | Readonly<{ left: string }>;

/** One question left out of the set, and why. */
export type LeftOut = Readonly<{ ticket: string; kind: Kind; why: string }>;

/** The session's answers as `tickets/session-answers.json` holds them. */
export type SessionFile = Readonly<{ answers: readonly SessionAnswer[] }>;

/** A ticket and its parent, as they stood when a question was asked. */
export type TicketsThen = Readonly<{ ticket: Ticket; parent: Ticket | null }>;
