import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { TicketRead } from "../ticket-source/ticket-read.types.ts";

/** A ticket's text, as a case writes it: its description. */
export type TicketText = { description: string };

/** The fake tracker of a case, with the lists of the calls it was asked. */
export type TrackerAndAsks = { tracker: TicketSource; asked: string[][] };

/** The Stop hook's mark of a Decisions round: the lines it added, and the head each pull request had. */
export type DecisionsMark = { added: string[]; heads: Record<string, string> };

/** A route that changes a run's queue, as a case makes it. */
export type QueueRoute = (queue: Queue) => Queue;

/** A step that changes a ticket's text, once it is written. */
export type TicketTextStep = (text: TicketText) => Promise<void>;

/** The options of a finished run in a case: the fields of its entry to change, and the description it was briefed with. */
export type FinishedRunOptions = { over?: Partial<Entry>; description?: string };

/** A ticket's text as its run was briefed, and as it is read now. */
export type BriefedAndRead = Readonly<{ briefed: TicketRead | undefined; read: TicketRead }>;

/** What a Decisions mark is written from: the run's directory, and the ticket's text as briefed and as read. */
export type DecisionsMarkSource = Readonly<{ dir: string; text: BriefedAndRead }>;
