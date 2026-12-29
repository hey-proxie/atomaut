import type { LedgerLine } from "../ledger/ledger.types.ts";
import type { Readers } from "../placeholders.types.ts";
import type { CannotAsk, LineLogger } from "./stall.types.ts";

/** The options of `observeWatched`: what the tick reads from. */
export type WatchedOptions = { lines: LedgerLine[]; readers: Readers; now: () => number; repo: string; log?: LineLogger; };

/** What `observeWatched` reports: the events to send, and the watched things that could not be read. */
export type WatchedObservation = { events: Record<string, unknown>[]; cannotAsk: CannotAsk[]; };

/** The repository a watched thing's link points into, and the time of its change. */
export type WatchedEventQuery = { repo: string; at: number; };

/** Hands out 1, 2, 3 and so on, one per call. */
export type NextNumber = () => number;

/** The clock a ledger stamps its lines with, in milliseconds. */
export type Clock = () => number;

/** The choices for a fresh ledger: whether it already holds the chairman's message. */
export type LedgerOptions = { holdsMessage?: boolean; };
