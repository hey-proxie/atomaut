// @ts-check
import type { PoolContext } from "../../pool/pool-context.ts";
import type { Repost } from "../../reviewer-port/reviewer-memory-file.types.ts";

/** A retry of a verdict that is scheduled for a head: its key, the reason it waits, and how long it waits. */
export type VerdictRetryRequest = Readonly<{ url: string; key: string; reason: string; wait?: number }>;

/** A verdict retry that waits until a time, and why it waits. */
export type RetryAtPart = Readonly<{ reason: string; retryAt: number }>;

/** A retry of a verdict restored from its record: the key, the repost it had before, and the line of the record. */
export type RestoreRetryRequest = Readonly<{ ctx: PoolContext; key: string; before: Repost | undefined; line: string }>;
