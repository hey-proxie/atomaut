/**
 * No `gh` in this file: its two reads and its dequeue are argument builders in `ticket-port/queue-entry-reads.ts`, run through the gate's `run`.
 * Of the repositories the gate reads, only the home one: the other scopes' queues are not asked.
 */

/** The machinery flag that lets the gate name and re-queue an entry whose checks never started. */
export const QUEUE_ENTRY_NO_RUN_FLAG = "queue.queueEntryNoRun";
