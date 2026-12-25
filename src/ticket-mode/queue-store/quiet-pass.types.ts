// @ts-check
import type { QueueStore } from "../pool/pool.ts";

/** A store watched for the sets that changed nothing: the store itself, and the stack of each such set. */
export type WatchedStore = Readonly<{ store: QueueStore; unchanged: string[] }>;
