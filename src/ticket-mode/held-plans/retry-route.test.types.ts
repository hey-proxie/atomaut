import type { Retried } from "./held-plans.types.ts";

/** The retry route's answer: the queue, and what it did with a held plan. */
export type RetryAnswer = Readonly<{ retried?: Retried; entries?: readonly unknown[] }>;
