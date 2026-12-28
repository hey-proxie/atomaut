import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";
import type { QueueAfter } from "../queue/queue-after-writing.types.ts";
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

/** A writer run whose written tickets are queued as it ends, with the failure it ended on, if any. */
export type QueueAfterWritingRequest = Readonly<{ run: WriterRun; tickets: readonly WriterTicket[]; failure: string }>;

/** A writer run whose keys of tickets are added to the queue, and how they are queued. */
export type AddTicketsRequest = Readonly<{ run: WriterRun; keys: readonly string[]; after: QueueAfter }>;

/** Whether the writer run the queue is adding tickets for is still running. */
export type StillRunning = () => boolean;

/** The keys of tickets to queue, how they are queued, and the check that the run is still running. */
export type QueueKeysRequest = Readonly<{ keys: readonly string[]; after: QueueAfter; isStillRunning: StillRunning }>;

/** One ticket a writer run made, read back from the tracker, with the problem found on the way, if any. */
export type MadeTicket = Readonly<{ ticket: WriterTicket; problem: string | null }>;

/** A ticket read back from the tracker: the ticket, or none when the tracker has none. */
export type FoundTicket = Readonly<{ found: Ticket | null }>;

/** A grill run that decided a ticket: the run, its folder and the ticket's key. */
export type GrillSettle = Readonly<{ run: WriterRun; place: RunPlace; key: string }>;

/** The answers a grill run wrote for a ticket, with the ticket as it reads now and the sections it still needs. */
export type GrillAnswers = Readonly<{ key: string; fresh: Ticket; needed: readonly string[]; answers: string }>;

/** A grill run that asks a person a question: the run, its folder and the question. */
export type AskPerson = Readonly<{ run: WriterRun; place: RunPlace; reason: string }>;

/** The tickets of a writer run as the record holds them, and the problem reading that record, if any. */
export type FiledOf = Readonly<{ tickets: WriterTicket[]; problem: string | null }>;

/** The links of a publish run that posted them. */
export type PublishedLinks = Readonly<{ links: readonly string[] }>;

/** The failure of a publish run that did not post. */
export type PublishFailure = Readonly<{ failure: string }>;

/** What a publish run ended with: its links, or its failure. */
export type PublishResult = PublishedLinks | PublishFailure;
