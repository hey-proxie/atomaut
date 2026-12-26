import type { AfterWriting } from "./queue-after-writing.types.ts";

// @ts-check
/**
 * The record of a run whose tickets were filed and not queued.
 * @param why the reason, in the board's or the queue's own words
 */
export function notQueued(why: string): AfterWriting {
  return { notQueued: `Written, but not queued: ${why.trim().replace(/[.\s]+$/, "")}. They are in the backlog.` };
}
