import type { PoolContext } from "../pool/pool-context.types.ts";
import type { readCheckWhenAnswered } from "./check-log-reading.ts";
// @ts-check

/** The fields of a reply a test sets over its defaults: who wrote it, and when. */
export type ReplyFields = { author: string; at: number };

/** A read of a check's log a test makes, with the clock's `advance`, which it then calls. */
export type Waited = Readonly<{ context: PoolContext; check: Parameters<typeof readCheckWhenAnswered>[1]; advance: (ms: number) => void }>;
