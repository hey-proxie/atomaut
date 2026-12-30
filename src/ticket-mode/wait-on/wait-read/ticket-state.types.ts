import type { TicketWait } from "../index.types.ts";

/** What a read of a wait on a ticket's pull request starts from (HEY-557): the ticket's state, and what had merged at the wait's first read. */
export type TicketRead = Readonly<{ stateType: string; mergedBefore: readonly string[] | undefined }>;

/** A wait on a pull request of a ticket (HEY-557). */
export type PullTicketWait = TicketWait & { until: "opened" | "merged" };
