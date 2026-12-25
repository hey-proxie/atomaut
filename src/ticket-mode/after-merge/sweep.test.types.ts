// @ts-check
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";

/** The entries of a queue, as the sweep test builds them. */
export type Entries = Queue["entries"];

/** A comment the sweep posted on a ticket. */
export type PostedComment = { key: string; body: string };

/** The tracker's comment, which a source may lack. */
export type CommentSource = { comment?: (key: string, body: string) => Promise<void> };

/** A queue that may carry a run log, which the sweep test sets. */
export type RunLogHolder = Queue & { runLog?: unknown };

/** A step the test runs, which writes to stderr. */
export type WorkStep = () => Promise<void>;
