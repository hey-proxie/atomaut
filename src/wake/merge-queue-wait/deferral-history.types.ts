import type { readFileSync, writeFileSync } from "node:fs";
import type { handoffBacklog } from "../../ticket-mode/seat-prompt/handoff-queue.ts";

/** What one tick saw of the deferred orders: the causeKeys deferred this tick, and the current time in epoch ms. */
export type DeferralTick = { keys: string[]; now: number; };

/** The seams the deferral history is read and written through, and the ledger an ended deferral is checked against. */
export type DeferralHistorySeams = { read?: typeof readFileSync; write?: typeof writeFileSync; ledgerPath?: string; };

/** One line of the deferral history file, the map it is read into, and the file it came from for the error message. */
export type DeferralHistoryLine = { line: string; path: string; since: Map<string, number>; };

/** What the stall signal reads from the tick: the deferred keys with their first time, the emitted keys, the backlog, the standing seats and the time. */
export type StalledOrdersGiven = {
  deferredSince: Map<string, number>; emitted: Set<string>; backlog: ReturnType<typeof handoffBacklog>; standing: Set<string>; now: number;
};
