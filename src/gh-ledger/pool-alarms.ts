// @ts-check

import { type LedgerEntry, parseLedger, HOUR_MS, NONE } from "./parse-ledger.ts";
import { existsSync, readFileSync, appendFileSync } from "node:fs";
import { callerScript } from "./top-callers.ts";
import { settle } from "./settle-points.ts";

export const PERCENT = 100;

/** A user's primary pool, GraphQL and REST each, per hour. A GitHub App's is larger (a floor of 5,000 that scales with the installation), so for an `app:<role>` this under-states the limit and the alarm fires EARLY, never late. */
export const POOL_POINTS = 5000;
export const ALARM_FRACTION = 0.7;
const ALARM_COMMAND = "pool-70pct";
const TOP_IN_ALARM = 3;

/**
 * A call's points against its pool: the cost the response carried, else ONE (a REST call is one; a GraphQL call with no `rateLimit` is its floor). A conditional request that answered 304 costs none and is counted as one, so a REST reading is an upper bound.
 * @param e the ledger line
 */
const spend = (e: LedgerEntry) => (poolOf(e) === null ? 0 : e.cost ?? 1);

/**
 * @param entry the ledger line
 * @returns the pool a ledger line spent: `graphql?` is a graphql call inferred from its command family; a cache hit, an incident and a queue event spend none
 */
function poolOf(entry: LedgerEntry): "graphql" | "core" | null {
  const resource = entry.resource.replace(/\?$/, "");
  return resource === "graphql" || resource === "core" ? resource : null;
}

type PoolAlarm = { account: string; resource: "graphql" | "core"; used: number; limit: number; fraction: number; top: { caller: string; command: string; points: number }[] };

const isoOf = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const alarmCommand = (resource: string) => `${ALARM_COMMAND} ${resource}`;

/** A session that spends more than this many points in ten minutes is named. */
const SESSION_POINTS = 500;
const SESSION_WINDOW_MS = 10 * 60_000;
const SESSION_ALARM_COMMAND = "session-500-10min";

type SessionAlarm = { account: string; session: string; used: number; endedAt: string; top: { caller: string; command: string; points: number }[] };

/**
 * Appends one incident line per pool past the line, and one per session past `SESSION_POINTS` in a ten-minute window, at most once an hour per pool
 * and per session: the ledger already holds the last one, so the check reads the ledger and no state file is kept. A ledger that is not there is
 * nothing to alarm on.
 * @param ledgerPath the ledger file to read and append to
 * @param nowMs the moment the alarms are read at
 * @returns the lines written
 */
export function recordPoolAlarms(ledgerPath: string, nowMs: number): string[] {
  if (!existsSync(ledgerPath)) return [];
  const entries = parseLedger(readFileSync(ledgerPath, "utf8"));
  const recently = (a: PoolAlarm) => entries.some((e) => e.resource === "incident" && e.account === a.account && e.command === alarmCommand(a.resource) && Date.parse(e.time) > nowMs - HOUR_MS);
  const sessionRecently = (a: SessionAlarm) => entries.some((e) => e.resource === "incident" && e.account === a.account && e.sessionId === a.session && e.command === SESSION_ALARM_COMMAND && Date.parse(e.time) > nowMs - HOUR_MS);
  const lines = [
    ...poolAlarms(entries, { nowMs }).filter((a) => !recently(a)).map((a) => alarmLine(a, nowMs)),
    ...sessionAlarms(entries, { nowMs }).filter((a) => !sessionRecently(a)).map((a) => sessionAlarmLine(a, nowMs)),
  ];
  if (lines.length > 0) appendFileSync(ledgerPath, `${lines.join("\n")}\n`);
  return lines;
}

/**
 * THE POOLS THAT PASSED `fraction` OF THEIR LIMIT in the hour ending at `now`, one per account and resource, each with its top callers.
 * The window is the last 60 minutes, not the pool's own (GitHub starts a user's hour at that user's first call and the ledger cannot
 * see it), so a reading can include points from before the reset: the alarm errs early, which is the side an alarm should err on.
 * @param entries the ledger lines
 * @param where the hour's end, the pool's limit and the share of it that raises the alarm
 * @param where.nowMs the hour ends here
 * @param where.limit the points a pool may spend in an hour
 * @param where.fraction the share of the limit that raises the alarm
 */
export function poolAlarms(entries: LedgerEntry[], { nowMs = Date.now(), limit = POOL_POINTS, fraction = ALARM_FRACTION }: { nowMs?: number; limit?: number; fraction?: number; } = {}): PoolAlarm[] {
  const pools = new Map<string, PoolTotal>();
  for (const entry of entries) addPoolSpend(pools, entry, nowMs);
  return [...pools.values()].filter((p) => p.used >= limit * fraction)
    .map((p) => ({ account: p.account, resource: p.resource, used: p.used, limit, fraction: p.used / limit,
      top: [...p.byCaller.values()].sort((a, b) => b.points - a.points).slice(0, TOP_IN_ALARM) }))
    .sort((a, b) => `${a.account}/${a.resource}`.localeCompare(`${b.account}/${b.resource}`));
}

type PoolTotal = { account: string; resource: "graphql" | "core"; used: number; byCaller: Map<string, { caller: string; command: string; points: number }> };

function addPoolSpend(pools: Map<string, PoolTotal>, entry: LedgerEntry, nowMs: number): void {
  const at = Date.parse(entry.time);
  const resource = poolOf(entry);
  if (resource === null || !withinHour(at, nowMs)) return;
  const pool = pools.get(`${entry.account}\t${resource}`) ?? { account: entry.account, resource, used: 0, byCaller: new Map() };
  const caller = callerScript(entry.caller);
  const row = pool.byCaller.get(`${caller}\t${entry.command}`) ?? { caller, command: entry.command, points: 0 };
  row.points += spend(entry);
  pool.used += spend(entry);
  pool.byCaller.set(`${caller}\t${entry.command}`, row);
  pools.set(`${entry.account}\t${resource}`, pool);
}

/**
 * The incident as ONE ledger line: resource `incident` (it spends no point), the pool in the command, and the callers in the caller field.
 * @param alarm the pool past its line, with its top callers
 * @param nowMs the moment the incident is written
 */
export function alarmLine(alarm: PoolAlarm, nowMs: number): string {
  const callers = alarm.top.map((t) => `${t.caller} [${t.command}] ${t.points}`).join("; ");
  const said = `${alarm.used}/${alarm.limit} ${alarm.resource} points (${Math.round(alarm.fraction * PERCENT)}%) in the last hour; top callers: ${callers}`;
  return [isoOf(nowMs), alarm.account, "incident", "", "0", alarmCommand(alarm.resource), NONE, said.replace(/[\t\n]/g, " "), NONE].join("\t");
}

/**
 * THE SESSIONS THAT SPENT MORE THAN `limit` POINTS IN SOME TEN-MINUTE WINDOW of the last hour, one per account and session, with the top callers of
 * that window. A line is counted at its settled cost (`settle`): a priced call is its movement off the pool's counter, and a line with no counter is its
 * floor of one. A line with no session (`-`, from before the session was kept) is no session and is counted nowhere here.
 * The window is the ten minutes ending at a line's own time, `(end - window, end]`. Exactly `limit` is not over it.
 * @param entries the ledger lines
 * @param where the hour's end, the session's limit and the window's length
 * @param where.nowMs the hour ends here
 * @param where.limit the points a session may spend in one window
 * @param where.windowMs the window's length, in ms
 */
export function sessionAlarms(entries: LedgerEntry[], { nowMs = Date.now(), limit = SESSION_POINTS, windowMs = SESSION_WINDOW_MS }: { nowMs?: number; limit?: number; windowMs?: number; } = {}): SessionAlarm[] {
  const sessions = sessionsOf({ entries: settle(entries), nowMs });
  const alarms: SessionAlarm[] = [];
  for (const record of sessions.values()) alarms.push(...worstAlarmsOf(record, { limit, windowMs }));
  return alarms.sort((a, b) => `${a.account}/${a.session}`.localeCompare(`${b.account}/${b.session}`));
}

function worstAlarmsOf(record: { account: string; session: string; events: SessionEvent[] }, { limit, windowMs }: { limit: number; windowMs: number }): SessionAlarm[] {
  record.events.sort((a, b) => a.at - b.at);
  const worst = worstWindow({ account: record.account, session: record.session, events: record.events, limit, windowMs });
  return worst === null ? [] : [worst];
}

/** One settled line of a session's window: when it was, the caller's script, the command and the settled points. */
type SessionEvent = { at: number; caller: string; command: string; points: number };

/**
 * The sessions of the ledger's last hour: each settled line with a session, inside the hour, is an event of its account's and session's. A line with no session (`-`, from before the
 * session was kept) is no session and is counted nowhere here. PURE.
 * @param grouped what is grouped
 * @param grouped.entries the settled ledger lines
 * @param grouped.nowMs the hour ends here
 */
function sessionsOf({ entries, nowMs }: { entries: LedgerEntry[]; nowMs: number; }): Map<string, { account: string; session: string; events: SessionEvent[] }> {
  const sessions = new Map<string, { account: string; session: string; events: SessionEvent[] }>();
  for (const entry of entries) addSessionEvent(sessions, entry, nowMs);
  return sessions;
}

function addSessionEvent(sessions: Map<string, { account: string; session: string; events: SessionEvent[] }>, entry: LedgerEntry, nowMs: number): void {
  const at = Date.parse(entry.time);
  if (!entry.sessionId || poolOf(entry) === null || !withinHour(at, nowMs)) return;
  const key = `${entry.account}\t${entry.sessionId}`;
  const session = sessions.get(key) ?? { account: entry.account, session: entry.sessionId, events: [] };
  session.events.push({ at, caller: callerScript(entry.caller), command: entry.command, points: spend(entry) });
  sessions.set(key, session);
}

/**
 * Whether `at` falls inside the hour ending `nowMs`. PURE.
 * @param at the moment of a ledger line, in ms
 * @param nowMs the hour ends here
 */
function withinHour(at: number, nowMs: number): boolean {
  return at > nowMs - HOUR_MS && at <= nowMs;
}

/**
 * The worst window of one session's events: the window `(end - windowMs, end]` whose settled spend is MORE than `limit` and largest, with its top callers, or `null` when no window is
 * over it (exactly `limit` is not over it). PURE.
 * @param windowed what is windowed
 * @param windowed.account the session's account
 * @param windowed.session the session
 * @param windowed.events the session's settled lines, oldest first
 * @param windowed.limit what a window's spend must exceed to be over it
 * @param windowed.windowMs the window's length, in ms
 */
function worstWindow({ account, session, events, limit, windowMs }: { account: string; session: string; events: SessionEvent[]; limit: number; windowMs: number; }): SessionAlarm | null {
  let scan: WindowScan = { first: 0, sum: 0, worst: null };
  for (let last = 0; last < events.length; last += 1) {
    scan = slideWindow(scan, { events, last, windowMs });
    scan = recordIfWorst(scan, { account, session, events, last, limit });
  }
  return scan.worst;
}

type WindowScan = { first: number; sum: number; worst: SessionAlarm | null };

function slideWindow(scan: WindowScan, { events, last, windowMs }: { events: SessionEvent[]; last: number; windowMs: number }): WindowScan {
  let { first, sum } = scan;
  sum += events[last].points;
  while (events[first].at <= events[last].at - windowMs) sum -= events[first++].points;
  return { ...scan, first, sum };
}

function recordIfWorst(scan: WindowScan, { account, session, events, last, limit }: { account: string; session: string; events: SessionEvent[]; last: number; limit: number }): WindowScan {
  if (scan.sum <= limit) return scan;
  if (scan.worst !== null && scan.sum <= scan.worst.used) return scan;
  return { ...scan, worst: { account, session, used: scan.sum, endedAt: isoOf(events[last].at), top: topCallersOf(events.slice(scan.first, last + 1)) } };
}

/**
 * The window's top callers: each caller's and command's settled spend in the window's events, most points first, at most {@link TOP_IN_ALARM}. PURE.
 * @param events the window's events, each with its caller, command and settled points
 */
function topCallersOf(events: SessionEvent[]): { caller: string; command: string; points: number }[] {
  const byCaller = new Map<string, { caller: string; command: string; points: number }>();
  for (const entry of events) addCallerPoints(byCaller, entry);
  return [...byCaller.values()].sort((a, b) => b.points - a.points).slice(0, TOP_IN_ALARM);
}

function addCallerPoints(byCaller: Map<string, { caller: string; command: string; points: number }>, entry: SessionEvent): void {
  const row = byCaller.get(`${entry.caller}\t${entry.command}`) ?? { caller: entry.caller, command: entry.command, points: 0 };
  row.points += entry.points;
  byCaller.set(`${entry.caller}\t${entry.command}`, row);
}

/**
 * The session alarm as ONE ledger line: resource `incident`, the command names the rule, the session in the session column, and the callers in the caller field.
 * @param alarm the session past its line, with its top callers
 * @param nowMs the moment the incident is written
 */
function sessionAlarmLine(alarm: SessionAlarm, nowMs: number): string {
  const callers = alarm.top.map((t) => `${t.caller} [${t.command}] ${t.points}`).join("; ");
  const said = `session ${alarm.session} spent ${alarm.used} points in the ten minutes ending ${alarm.endedAt} (more than ${SESSION_POINTS}); top callers: ${callers}`;
  return [isoOf(nowMs), alarm.account, "incident", "", "0", SESSION_ALARM_COMMAND, NONE, said.replace(/[\t\n]/g, " "), alarm.session].join("\t");
}
