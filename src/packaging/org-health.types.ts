/** An order the org-health tick offers, as the tests read it: its session, cause, subject, prompt and discriminator. */
export type HealthOrder = { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string };

/** A last merge `readLatestMerge` found: when it merged and in which repository. */
export type LastMerge = { at: number; repo: string };

/** A pull request as the last-merge reading reads it: its number, and when it merged if it did. */
export type PullMergeRecord = { number: number; merged_at: string | null };
