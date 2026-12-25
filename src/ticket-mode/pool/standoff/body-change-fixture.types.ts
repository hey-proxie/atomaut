import type { FakePull } from "../../../plugins/fakes/code-host.ts";
import type { PoolDependencies } from "../pool-seams.types.ts";

/** The options of a queued board: the pool's dependencies it replaces in part, and the fields laid over the pull request before the watch. */
export type QueuedBoardOptions = { dependencies?: Partial<PoolDependencies>; over?: Partial<FakePull> };
