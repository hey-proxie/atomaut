import type { Suggestion } from "../../src/tickets/queueing/use-suggestion.types.ts";

/** The SSH link to the instance: while `down`, its queue read cannot reach it, which the Unreachable page draws. */
export type Link = { down: boolean };

/** Options of the stand: workers `paused`, an SSH `link` that a check can take down, and the `suggestion` the queue bar is answered with. */
export type Options = Readonly<{ paused?: boolean; link?: Link; suggestion?: Suggestion }>;

/** A run's times as the stand holds them: when it was queued, started and finished, in milliseconds. */
export type Timed = Readonly<{ queuedAt?: number; startedAt?: number; finishedAt?: number }>;
