import type { Blocked, Repost } from "../reviewer-port/reviewer-memory-file.types.ts";

/** A head's repost record that holds the head back for its paperwork: its block names the misses. */
export type HeldRepost = Repost & Readonly<{ blocked: Blocked & Required<Pick<Blocked, "misses">> }>;
