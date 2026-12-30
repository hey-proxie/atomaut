// @ts-check
import type { PoolContext } from "../../pool/pool-context.ts";

/** A query for a pull request's replies since a time, through the pool. */
export type RepliesAfterQuery = Readonly<{ ctx: PoolContext; url: string; key: string; since: number }>;

/** A query about a pull request's replies, through the pool, by its key. */
export type ReplyQuery = Readonly<{ ctx: PoolContext; url: string; key: string }>;
