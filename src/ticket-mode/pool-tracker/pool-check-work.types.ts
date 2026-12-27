import type { PoolDependencies } from "../pool/pool-seams.types.ts";

/** What the sweep of the checks' work tickets remembers of one pool: when it last read their states, and what it has already said. */
export type WorkMemory = { readAt: number | null; said: Set<string> };

/** What the requests read in one sweep came to: the tickets each filed, and the requests that left the board. */
export type Followed = { filed: Map<string, readonly string[]>; gone: Set<string> };

/** How a test's world differs from the usual one: a plan pattern, no ticket writer, the tickets' states, and how tickets are queued (`none`: the board cannot). */
export type WorldGiven = { plan?: string; writer?: boolean; states?: Map<string, string>; queueWritten?: PoolDependencies["queueWritten"] | "none" };
