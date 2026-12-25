import type { AnswerRecord } from "./session-answers.types.ts";

/** A run being woken: its answers file, its tickets, when it first started, the time of the wake, the asks whose answers the wait's own words already carry, and where a failure is said. */
export type WakingRun = Readonly<{ path: string; keys: readonly string[]; since: number; now: number; worded: readonly string[]; say: (line: string) => void }>;

/** The answers a wake hands over, each marked told, or why it must not be sent. */
export type HandOver = Readonly<{ answers: readonly AnswerRecord[] }> | Readonly<{ refusal: string }>;
