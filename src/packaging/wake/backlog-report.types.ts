import type { QueuedOrder } from "./index.types.ts";

/** What one backlog tick is run with: the queued orders, the text on stdin, and the status herdr gives the session. */
export type TickOptions = { queued: QueuedOrder[]; stdin?: string; herdr?: string | null };
