// @ts-check
import type { Health } from "../../../scripts/loop-load-program/reads.types.ts";

/** What a round of answers is checked with: the port, the held call's log, the round and the health readings taken so far. */
export type RoundAnswerOptions = { port: number; holdLog: string; round: number; healths: Health[] };

/** The queue a read shows, where only its pause is named. */
export type PausedQueue = { paused?: boolean };
