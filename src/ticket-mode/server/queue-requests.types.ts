import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { QueuedChoice } from "../queue/person-actions/queue-rechoose.types.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { QueueView } from "../queue-view/queue-view.ts";

/** What `/api/queue-children` answers: the queue after, the keys it queued, and a note on any it left out or ordered by identifier, or null. */
export type QueueChildrenView = Readonly<{ queue: QueueView; keys: readonly string[]; note: string | null }>;

/** The tickets a parent's open sub-issues read as, and the ones among them that are themselves parents, with the tracker's note on the order. */
export type ChildTickets = Readonly<{ tickets: Ticket[]; nested: readonly string[]; note: string | null }>;

/** What a `POST /api/queue` answers: the queue after it, and what was done with each key. */
export type QueueRequestView = QueueView & Readonly<{ choices: readonly QueuedChoice[] }>;

/** A queue as sent, read for what the list leaves to a run's own page, which a test asserts is absent. */
export type UnsentQueue = Readonly<{ entries: readonly Partial<Entry>[]; runLog?: Queue["runLog"] }>;
