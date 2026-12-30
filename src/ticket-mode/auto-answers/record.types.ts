import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { AutoAnswer } from "../queue/ticket-reads/auto-answer-record.types.ts";

/** One automatic answer as the record keeps it, for both kinds: its ticket, its sources by their labels, and when a person overruled it. */
export type KeptAnswer = Readonly<Pick<AutoAnswer, "question" | "answer" | "confidence" | "at" | "pull" | "overruledAt">> & Readonly<{ key: string; sources: readonly string[] }>;

/** The record's file: the answers, oldest first, and when the list was last read. */
export type AnswerRecord = Readonly<{ readAt?: number; answers: readonly KeptAnswer[] }>;

/** The answers of a window, and when it opened. */
export type AnswersSince = Readonly<{ since: number; answers: readonly KeptAnswer[] }>;

/** Where a read's window starts, and whether the caller asked for that start or took the default. */
export type Window = Readonly<{ since: number; isAsked: boolean }>;

/** A person's decision, and when it was recorded. */
export type Overruling = Readonly<{ text: string; now: number }>;

/** A change of the queue, from `before` to `after`, at `now`. */
export type QueueMove = Readonly<{ before: Queue; after: Queue; now: number }>;

/** What a store that keeps the record needs: where, the clock, and where a failure is said. */
export type Keeping = Readonly<{ stateDir: string; now: () => number; say: (line: string) => void }>;
