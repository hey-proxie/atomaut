/**
 * The types of `reads.ts`.
 */

import type { HealthView,RequestHealthView } from "../../src/ticket-mode/instance-health/health-route.types.ts";

/** One read route's times and the statuses it answered with: the p50, p99 and max in ms. */
export type RouteTimes = Readonly<{ route: string; p50Ms: number; p99Ms: number; maxMs: number; statuses: readonly number[] }>;

/** What the instance's `/api/health` answers: the request thread's view, or the one thread's of an instance from before it. */
export type Health = RequestHealthView | HealthView;

/** How many rounds `readRounds` makes, and for how long it starts them: ROUNDS and READS_FOR_MS unless a test asks for fewer. */
export type RoundLimits = Readonly<{ rounds: number; forMs: number }>;

/** Every read route's times, as the rounds fill them: each read's ms, and each status it answered with. */
export type ReadTimes = Map<string, { ms: number[]; statuses: number[] }>;

/** One timed read: how long it took in ms, its status (0 when no answer came), its body and the error that stopped it, if one did. */
export type ReadAnswer = Readonly<{ ms: number; status: number; body: string; error?: string }>;

/** One read that got an answer: how long it took in ms, its status and its body. */
export type AnsweredRead = Readonly<{ ms: number; status: number; body: string }>;

/** Every read route's times and statuses, the last health answer, and how many rounds were made. */
export type RoundsRead = Readonly<{ routes: readonly RouteTimes[]; health: Health | null; rounds: number }>;
