import type { QueueRemoval } from "../../plugins/contracts/code-host.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { RunRead } from "../queue-returns/queue-returns.types.ts";
import type { FollowedRead } from "./problem.types.ts";
import type { QueueLook, QueueWatch } from "./queue-removal.types.ts";

/** One followed pull request's look on the board, and how long (`retryMs`) a failed read of a run, or a refused ask, waits. */
export type Watch = Readonly<{ context: PoolContext; url: string; look: QueueLook; retryMs: number }>;

/** What the merge queue's watch is given: the look's reads, what the record kept before, and how long a failed read or a refused ask waits. */
export type WatchQueueInput = Readonly<{ read: FollowedRead; kept: QueueWatch | undefined; retryMs: number }>;

/** A removal whose failed jobs are wanted, with its run when it was read already. */
export type RemovalRead = Readonly<{ removal: QueueRemoval; read?: RunRead | undefined }>;
