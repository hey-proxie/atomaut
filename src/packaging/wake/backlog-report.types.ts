import type { QueuedOrder } from "./index.types.ts";

/** What one backlog tick is run with: the queued orders, the text on stdin, and the status herdr gives the session. */
export type TickOptions = { queued: QueuedOrder[]; stdin?: string; herdrDown?: boolean };
/** One tick as the runner gets it: the queue, the gate's stdin, and herdr's status for the session (null when herdr cannot answer). */
export type TickRun = { queued: QueuedOrder[]; stdin: string; herdr: string | null };
