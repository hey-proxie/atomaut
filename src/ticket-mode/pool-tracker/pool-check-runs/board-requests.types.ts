import type { CheckRecord } from "../../after-merge/checks.ts";
import type { QueueAfter } from "../../queue/queue-after-writing.types.ts";
import type { TicketSettings } from "../../settings/index.types.ts";

/** A capability a check could not run for, and the checks parked on it. */
export type CapabilityRequest = { capability: string; checks: CheckRecord[] };

/** Builds the request a run is queued with, once the board is updated. */
export type RequestOf = () => string;

/** A new-ticket request the board queues for itself, with the ticket writer the machine names for it. */
export type BoardRequest = Readonly<{ id: string; writer: NonNullable<TicketSettings["writer"]>; requestOf: RequestOf; queueAfter?: QueueAfter }>;
