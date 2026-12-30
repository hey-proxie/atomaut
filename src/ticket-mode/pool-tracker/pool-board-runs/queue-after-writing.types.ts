import type { QueueAfter } from "../../queue/queue-after-writing.types.ts";
import type { WriterRun, WriterTicket } from "../../queue/queue-entries-and-outcomes.ts";

/** A writer run whose written tickets are queued as it ends, with the failure it ended on, if any. */
export type QueueAfterWritingRequest = Readonly<{ run: WriterRun; tickets: readonly WriterTicket[]; failure: string }>;

/** A writer run whose keys of tickets are added to the queue, and how they are queued. */
export type AddTicketsRequest = Readonly<{ run: WriterRun; keys: readonly string[]; after: QueueAfter }>;

/** Whether the writer run the queue is adding tickets for is still running. */
export type StillRunning = () => boolean;

/** The keys of tickets to queue, how they are queued, and the check that the run is still running. */
export type QueueKeysRequest = Readonly<{ keys: readonly string[]; after: QueueAfter; isStillRunning: StillRunning }>;
