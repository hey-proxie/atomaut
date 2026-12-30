import type { RunPlace } from "../pool/pool-paths.types.ts";
import type { WriterRun, WriterTicket } from "../queue/queue-entries-and-outcomes.ts";
import type { WrittenTicket } from "../run-filing/tickets.types.ts";

/** The folder and the outcome text of a finished writer run, as the board reads them. */
export type WriterFinish = Readonly<{ place: RunPlace; text: string }>;

/** A writer run, its folder and the outcome text its agent wrote, as read. */
export type WriterOutcome = Readonly<{ run: WriterRun; place: RunPlace; text: string }>;

/** The tickets a writer run filed, with the folder they were filed from. */
export type FiledTickets = Readonly<{ dir: string; tickets: readonly WrittenTicket[] }>;

/** The record of the tickets a writer run made: the ones read back, and the problems found on the way. */
export type Made = Readonly<{ tickets: WriterTicket[]; problems: string[] }>;

/** The tickets a writer run made, and the reason it ended with them, when there is one. */
export type EndWithTickets = Readonly<{ made: Made; reason: string | undefined }>;

/** A grill run that decided a ticket: the run, its folder and the ticket's key. */
export type GrillSettle = Readonly<{ run: WriterRun; place: RunPlace; key: string }>;

/** A grill run that asks a person a question: the run, its folder and the question. */
export type AskPerson = Readonly<{ run: WriterRun; place: RunPlace; reason: string }>;

/** The links of a publish run that posted them. */
export type PublishedLinks = Readonly<{ links: readonly string[] }>;

/** The failure of a publish run that did not post. */
export type PublishFailure = Readonly<{ failure: string }>;

/** What a publish run ended with: its links, or its failure. */
export type PublishResult = PublishedLinks | PublishFailure;
