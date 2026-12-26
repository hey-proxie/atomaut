import type { LedgerEntry } from "./index.types.ts";

/** One caller's spend under one command: the caller's script, the command, and the points it spent. */
export type CallerSpend = { caller: string; command: string; points: number };

/** A pool past its alarm line in the hour, with its top callers. */
export type PoolAlarm = { account: string; resource: "graphql" | "core"; used: number; limit: number; fraction: number; top: CallerSpend[] };

/** A session that spent more than its limit in one ten-minute window, with the top callers of that window. */
export type SessionAlarm = { account: string; session: string; used: number; endedAt: string; top: CallerSpend[] };

/** One pool's points in the hour, by caller and command. */
export type PoolTotal = { account: string; resource: "graphql" | "core"; used: number; byCaller: Map<string, CallerSpend> };

/** The options of `poolAlarms`: the hour's end, the pool's limit, and the share of the limit that raises the alarm. */
export type PoolAlarmsOptions = { nowMs?: number; limit?: number; fraction?: number; };

/** The options of `sessionAlarms`: the hour's end, the points a session may spend in one window, and the window's length. */
export type SessionAlarmsOptions = { nowMs?: number; limit?: number; windowMs?: number; };

/** One settled line of a session's window: when it was, the caller's script, the command and the settled points. */
export type SessionEvent = { at: number; caller: string; command: string; points: number };

/** One session's settled events in the hour, keyed by its account and session. */
export type SessionRecord = { account: string; session: string; events: SessionEvent[] };

/** The limits a session's windows are read against: the points a window may spend, and the window's length. */
export type WindowLimits = { limit: number; windowMs: number };

/** The inputs of `worstWindow`: a session's identity and its settled events, with the limits of its windows. */
export type WorstWindowInput = SessionRecord & WindowLimits;

/** The worst window found so far while the window slides over one session's events. */
export type WindowScan = { first: number; sum: number; worst: SessionAlarm | null };

/** The inputs of `slideWindow`: a session's events, the index of the window's last event, and the window's length. */
export type SlideWindowInput = { events: SessionEvent[]; last: number; windowMs: number };

/** The inputs of `recordIfWorst`: a session's identity and events, the index of the window's last event, and the limit. */
export type RecordWorstInput = { account: string; session: string; events: SessionEvent[]; last: number; limit: number };


/** The fields a test's hand-made ledger line may replace: the account, resource, cost, status, command and caller. */
export type LedgerLineOverrides = Partial<{ account: string; resource: string; cost: number | ""; status: number; command: string; caller: string }>;

/** The inputs of `sessionsOf`: the settled ledger lines and the hour's end. */
export type SessionsOfInput = { entries: LedgerEntry[]; nowMs: number; };
