import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { Hold } from "./decide.types.ts";

/**
 * Why a parked run holds a pull request: the ask (or, with `needsHuman`, the reason the run stopped for), the `at` of the note that declared it, and the pull request's `head` as last read while the ask was open.
 * `answered` marks one that is no longer open, and `dropped` one its run waits on no more although nobody answered it.
 */
export type AskHold = Readonly<{ text: string; at: number; head?: string; answered?: true; dropped?: true; needsHuman?: true }>;

/** The tickets of one run, whose first names it. */
export type Run = readonly Entry[];

/** What a run is parked on now, and the ticket it is for. */
export type Standing = Readonly<{ key: string; ask: AskHold }>;

/** A held pull request, by its `url` and its record `hold`. */
export type HeldPull = Readonly<{ url: string; hold: Hold }>;

/** A pull request, by its `url`, with the `ask` it is held by and whether a person `isAnswered` it. */
export type AskedPull = Readonly<{ url: string; ask: AskHold; isAnswered: boolean }>;

/** Whether the run that reads a pull request is `isRunning`, which decides whether a moved head is a push. */
export type AskHeadRead = Readonly<{ isRunning: boolean }>;
