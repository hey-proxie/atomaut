import type { PoolContext } from "../pool/pool-context.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { WaitDays } from "./record.types.ts";

/** What a pool holds of the record between passes: the record as it last read or wrote it, and the reason it last said for a failure. */
export type Held = Readonly<{ record: WaitDays | null; said: string | null }>;

/** What one pass saw: its pool, the queue as it left it, and when. */
export type Pass = Readonly<{ context: PoolContext; queue: Queue; at: number }>;

/** Reads the text of the file at a path, or throws when it cannot. */
export type ReadText = (file: string) => string;
