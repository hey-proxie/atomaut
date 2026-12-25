import type { PoolLeftOf, RunQueued } from "./retry-queue.types.ts";

/** The options of `ghQueueTick`: the home the account folders sit in, the clock, the runner, and the refused-pool reader. */
export type QueueTickOptions = { home?: string; nowMs?: number; run?: RunQueued; poolLeftOf?: PoolLeftOf; };

/** What one account directory's tick needs: its path, whether it is an account, the clock, the runner, the refused-pool reader, and the lines the tick says. */
export type TickDirectoryInput = Readonly<{ dir: string; isAccount: boolean; nowMs: number; run: RunQueued; poolLeftOf: PoolLeftOf; said: string[]; }>;
