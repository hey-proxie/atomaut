import type { TraceEvent } from "./event-types.ts";

/** A send from a session's log: who sent it (`null` for a caller that could not be named), and when it was sent. */
export type Send = { from: string | null; at: number };

/** Who sent a logged record, and when, from either log's shape; `from` is `undefined` for a line that is no send. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the prompt logs another tool writes give a send with no session as null and a line that is no send as absent, and the two are told apart
export type SenderOf = { from: string | null | undefined; at: unknown; };

/** A window of time in milliseconds: from its first time, up to but not including its last. */
export type OutcomeWindow = { from: number; to: number; };

/** The wakes of one cause, split by outcome: wrote, no-op, escalated, not told (`null`), and the part of the not told that is unsettled. */
export type OutcomeRow = { cause: string; wakes: number; wrote: number; noOp: number; escalated: number; null: number; unsettled: number };

/** What `countedHours` reads: the ledger's calls per hour and account, and the store's events. */
export type CountedHoursInput = { ledgerCalls: Map<string, number>; events: TraceEvent[]; };

/** What `wakeOutcomes` reads: the store's events, the sends known from the logs, whether the ledger is whole over a window, and the current time. */
export type WakeOutcomesInput = { events: TraceEvent[]; sends: Send[]; readable: (from: number, to: number) => boolean; now: number; };

/** What `wakeOutcomes` reads to rule on one wake. */
export type Evidence = { turnsOfWake: Map<string, TraceEvent[]>; callsOf: Map<string, TraceEvent[]>; sends: Send[]; readable: (from: number, to: number) => boolean; now: number; };

/** One wake with the wake of its session that follows it, and the turns of its own. */
export type OutcomeOfWakeInput = { wake: TraceEvent; next: TraceEvent | undefined; turns: TraceEvent[]; };

/** The times a wake's span is cut from: its order, its last turn, and the session's next order, if there is one. */
export type WakeWindowInput = { wakeAt: number; lastTurnAt: number; nextAt: number | undefined; };

/** What `outcomeSplit` reads: the store's events, and the window of time whose wakes are split. */
export type OutcomeSplitInput = { events: TraceEvent[]; window: OutcomeWindow; };

/** The split of the wakes of a window by cause: the window, the total over all causes, and one row per cause. */
export type OutcomeSplit = { window: OutcomeWindow; total: OutcomeRow; byCause: OutcomeRow[]; };

/** Turns a time into its hour's name, remembering each distinct hour. */
export type HourNamer = (ms: number) => string;
