/**
 * Split out of `src/gh-ledger.ts` so every part stays within 500 lines (max-lines burndown, module 70 declarations).,Moved: ALARM_COMMAND, ALARM_FRACTION, HOUR_CHARS, HourCallers, MAX_QUEUED_AGE_MS, MAX_RETRIES_PER_TICK, NONE, NO_READING, NO_VERDICT, PRIMARY_REFUSAL, PoolAlarm, PoolLeftOf, QUEUE_DIR, QueuedCall, RETRY_BASE_SECONDS, RETRY_CAP_SECONDS, RETRY_MAX_BUFFER, RETRY_TIMEOUT_MS, RefusalKind, RetryEvent, RetryOutcome, RunQueued, RunResult, SESSION_ALARM_COMMAND, SESSION_POINTS, SESSION_WINDOW_MS, SessionAlarm, SessionEvent, TOP_IN_ALARM, TickDirPr, VERDICT, Verdict, accountDirs, alarmCommand, alarmLine, argvOf, attemptCall, commandOf, dueCalls, failEntry, filesOf, firstLine, followUpsOf, ghQueueTick, hourRowOf, hourRows, isoOf, perHour, perHourCallers, poolAlarms, poolLeftOfQueued, readEntry, readIfThere, readQueue, recordPoolAlarms, refusalKind, removeEntry, renderPerHour, requeue, retryDue, runFollowUps, sessionAlarmLine, sessionAlarms, sessionsOf, spawnQueued, spend, tickOneDir, topCallersOf, verdictOf, worstWindow. The reasoning each declaration carries moved with it.
 */
// @ts-check

import {
  appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { poolFromHeaders } from "./api-pool.ts";
import { rows } from "./plugins/rows.ts";
import {
  DEFAULT_TOP, HOUR_MS, NO_CALLER, PERCENT, POOL_POINTS, SECONDARY_REFUSAL, callerScript, metaOf,
  parseLedger, points, poolOf, probeFor, readCost, settle, withinHour,
} from "./gh-ledger-m1.ts";
import type { HourRow, LedgerEntry } from "./gh-ledger-m1.ts";

const HOUR_CHARS = "2026-10-08T13".length;

type HourCallers = { hour: string; callers: { caller: string; calls: number; read: number; floor: number }[] };

/**
 * WHO SPENT EACH HOUR: per UTC hour, the `limit` callers with the most floor points, from the same two files `perHour` adds. A caller is the script (`callerScript`),
 * so the ledger's lines and the rollup's rows land in one bucket; a row with no caller is `NO_CALLER` and is never folded into a script it may not belong to.
 * @param entries the ledger's lines
 * @param rollup the rollup's rows
 * @param [where]
 * @param where.account the string
 * @param where.resource the string
 * @param where.limit WHO SPENT EACH HOUR: per UTC hour, the `limit` callers with the most floor points, from the same two files `perHour` adds.
 * @returns oldest hour first
 */
export function perHourCallers(entries: LedgerEntry[], rollup: HourRow[], { account, resource, limit = DEFAULT_TOP }: { account?: string; resource?: string; limit?: number; } = {}): HourCallers[] {
  const byKey: Map<string, { hour: string; caller: string; calls: number; read: number; floor: number }> = new Map();
  for (const hourRow of hourRows(entries, rollup, { account, resource })) {
    const caller = hourRow.caller ?? NO_CALLER;
    const row = byKey.get(`${hourRow.hour}\t${caller}`) ?? { hour: hourRow.hour, caller, calls: 0, read: 0, floor: 0 };
    row.calls += hourRow.calls;
    row.read += hourRow.read;
    row.floor += hourRow.floor;
    byKey.set(`${hourRow.hour}\t${caller}`, row);
  }
  const byHour: Map<string, HourCallers["callers"]> = new Map();
  for (const { hour, ...reading } of byKey.values()) byHour.set(hour, [...(byHour.get(hour) ?? []), reading]);
  return [...byHour].sort(([a], [b]) => a.localeCompare(b))
    .map(([hour, callers]) => ({ hour, callers: callers.sort((a, b) => b.floor - a.floor || b.calls - a.calls || a.caller.localeCompare(b.caller)).slice(0, limit) }));
}

/**
 * @param hours @param {HourCallers[]} [callers] when given (`--top`), each hour's line is followed by its top callers
 * @returns one line per hour; a ledger and a rollup with nothing for the account say so, never print an empty reading
 */
export function renderPerHour(hours: ReturnType<typeof perHour>, callers?: HourCallers[]): string {
  if (hours.length === 0) return "gh ledger: no calls recorded for that account and resource\n";
  const lines = hours.flatMap((hourRow) => [
    `${hourRow.hour}Z  ${String(hourRow.calls).padStart(6)} calls  ${String(hourRow.read).padStart(6)} points read  ${String(hourRow.floor).padStart(6)} floor points`
      + (hourRow.moved === undefined ? "" : `  ${String(hourRow.moved).padStart(6)} moved by the pool's counter`),
    ...(callers?.find((c) => c.hour === hourRow.hour)?.callers ?? []).map((c) =>
      `    ${String(c.floor).padStart(6)} floor points (${String(c.read).padStart(6)} read)  ${String(c.calls).padStart(6)} calls  ${c.caller}`),
  ]);
  return `${lines.join("\n")}\n`;
}

/**
 * One reading per UTC hour for one account's one resource: the calls, the points the responses REPORTED (`read`) and the floor, which adds one point for every
 * graphql call that did not report (`points`). The ledger's lines and the rollup's rows are the same quantity in two forms, so they are added, never chosen between.
 * @param entries the ledger's lines
 * @param rollup the rollup's rows
 * @param [where]
 * (agent-org#1420) `moved` is what the pool's own counter moved over the hour, present only for an hour a counter reading closed a movement in: a floor is not called a measurement.
 * @param where.account the string
 * @param where.resource the string
 * @returns oldest hour first
 */
export function perHour(entries: LedgerEntry[], rollup: HourRow[], { account, resource }: { account?: string; resource?: string; } = {}): { hour: string; calls: number; read: number; floor: number; moved?: number; }[] {
  const byHour: Map<string, { hour: string; calls: number; read: number; floor: number; moved?: number; }> = new Map();
  for (const hourRow of hourRows(entries, rollup, { account, resource })) {
    const row = byHour.get(hourRow.hour) ?? { hour: hourRow.hour, calls: 0, read: 0, floor: 0 };
    row.calls += hourRow.calls;
    row.read += hourRow.read;
    row.floor += hourRow.floor;
    if (hourRow.moved !== undefined) row.moved = (row.moved ?? 0) + hourRow.moved;
    byHour.set(hourRow.hour, row);
  }
  return [...byHour.values()].sort((a, b) => a.hour.localeCompare(b.hour));
}

/** The rollup's rows and the ledger's lines, as the one kind of row they are, for one account's one resource if named. */
const hourRows = (entries: LedgerEntry[], rollup: HourRow[], { account, resource }: { account?: string; resource?: string; }): HourRow[] =>
  [...rollup, ...settle(entries).map(hourRowOf)].filter((r) => (account === undefined || r.account === account) && (resource === undefined || r.resource === resource));

/** @param e @returns {HourRow} one call as the row it adds to its hour */
const hourRowOf = (e: LedgerEntry): HourRow => ({ hour: e.time.slice(0, HOUR_CHARS), account: e.account, resource: e.resource.replace(/\?$/, ""), calls: 1, read: readCost(e), floor: points(e), caller: callerScript(e.caller), ...(e.moved ? { moved: e.moved } : {}) });

export const QUEUE_DIR = "refused-queue";

const RETRY_BASE_SECONDS = 120;

const RETRY_CAP_SECONDS = 3600;

const MAX_QUEUED_AGE_MS = 6 * HOUR_MS;

const MAX_RETRIES_PER_TICK = 10;

const RETRY_TIMEOUT_MS = 60_000;

export const ALARM_FRACTION = 0.7;

const ALARM_COMMAND = "pool-70pct";

const TOP_IN_ALARM = 3;

type RefusalKind = "primary" | "secondary";

const PRIMARY_REFUSAL = /api rate limit (?:already )?exceeded|rate limit exceeded|HTTP 429/i;

export type QueuedCall = {
  id: string; dir: string; argv: string[]; then: string[][]; queuedAtS: number; resetAtS: number; attempts: number;
  kind: RefusalKind; resource: string; cwd: string; workspace: string; session: string;
};

const NONE = "-";

type RunResult = { status: number | null; stderr: string; stdout?: string };

export type RunQueued = (call: QueuedCall, argv: string[]) => RunResult;

/** (#1518) The refused pool's `x-ratelimit-remaining` for a call's account, or null when there is no answer. {@link poolLeftOfQueued} reads it through the run that makes the call, so the probe goes as the same account. */
type PoolLeftOf = (call: QueuedCall, stderr: string) => number | null;

type RetryEvent = "completed" | "requeued" | "failed";

type RetryOutcome = { id: string; command: string; event: RetryEvent; detail: string };

/** The most a queued call may print: `spawnSync`'s own default, which this retry has always run under. */
const RETRY_MAX_BUFFER = 1024 * 1024;

type PoolAlarm = { account: string; resource: "graphql" | "core"; used: number; limit: number; fraction: number; top: { caller: string; command: string; points: number }[] };

/** A session that spends more than this many points in ten minutes is named (agent-org#1517). A manager's drain was a burst the hour's 70% line saw too late. */
const SESSION_POINTS = 500;

const SESSION_WINDOW_MS = 10 * 60_000;

const SESSION_ALARM_COMMAND = "session-500-10min";

type SessionAlarm = { account: string; session: string; used: number; endedAt: string; top: { caller: string; command: string; points: number }[] };

/**
 * ONCE PER TICK: make every queued call whose reset has passed, write the 70% incident for any pool past it. Returns the lines for the tick log, none when nothing
 * was queued and nothing alarmed. A queue that cannot be read is said, never skipped silently, and the ledger and the other account are still read.
 * @param [deps]
 * @param deps.home the string
 * @param deps.nowMs the number
 * @param deps.run the RunQueued
 * @param deps.poolLeftOf the PoolLeftOf
 */
export function ghQueueTick({ home = process.env.A11Y_GH_QUEUE_HOME ?? homedir(), nowMs = Date.now(), run = spawnQueued, poolLeftOf = poolLeftOfQueued(run) }: { home?: string; nowMs?: number; run?: RunQueued; poolLeftOf?: PoolLeftOf; } = {}): string[] {
  if (process.env.A11Y_GH_QUEUE === "off") return [];
  const said: string[] = [];
  for (const dir of [...accountDirs(home), join(home, ".config", "gh")]) {
    tickOneDir({ dir, isAccount: accountDirs(home).includes(dir), nowMs, run, poolLeftOf, said });
  }
  return said;
}

/**
 * The real run: `gh` as the account whose queue this is, from the directory it was asked in, with its stdin, as its session and workspace (so a comment carries the role that wrote it). The process is the code host's
 * (A11-160, step 9), a runner that never throws; the account, the directory, the bound and the stdin are this retry's policy and are asked of it.
 */
export const spawnQueued: RunQueued = (call, argv) => {
  if (call.cwd !== "" && !existsSync(call.cwd)) return { status: 1, stderr: `the directory the call was made from is gone: ${call.cwd}` };
  const stdinPath = join(call.dir, `${call.id}.stdin`);
  const env: Record<string, string> = { GH_CONFIG_DIR: dirname(call.dir), A11Y_GH_QUEUE_RETRY: "1" };
  if (call.workspace !== NONE) env.HERDR_WORKSPACE_ID = call.workspace;
  if (call.session !== NONE) env.CLAUDE_CODE_SESSION_ID = call.session;
  if (call.argv[0] === "pr" && call.argv[1] === "create") env.A11Y_PR_OPEN = "1"; // only `pr:open` queues a create
  const run = rows().answeringRunnerWith({ ...(call.cwd === "" ? {} : { cwd: call.cwd }), env, timeoutMs: RETRY_TIMEOUT_MS, maxBuffer: RETRY_MAX_BUFFER });
  const result = run(argv, { input: existsSync(stdinPath) ? readFileSync(stdinPath, "utf8") : "" });
  // A call that could not start or was cut has no status, and its stderr is the reason (the code host puts the spawn error there).
  return { status: result.status, stderr: result.stderr, stdout: result.stdout };
};

/** The account config directories whose ledgers and queues the gate reads. NEVER the person's `~/.config/gh`: the gate does not act as the human, so it retries no call there. */
const accountDirs = (home: string = homedir()) => [join(home, "workers", "gh"), join(home, "leads", "gh")];

type TickDirPr = Readonly<{ dir: string; isAccount: boolean; nowMs: number; run: RunQueued; poolLeftOf: PoolLeftOf; said: string[]; }>;

function tickOneDir({ dir, isAccount, nowMs, run, poolLeftOf, said }: TickDirPr): void {
  try {
    if (isAccount) retryDue(join(dir, QUEUE_DIR), { nowMs, run, poolLeftOf }).forEach((o) => said.push(`gh-queue: ${o.event} ${o.id} [${o.command}] in ${dir}: ${o.detail}`));
    for (const line of recordPoolAlarms(join(dir, "gh-calls.tsv"), nowMs)) said.push(`gh-queue: pool alarm in ${dir}: ${line.split("\t")[7]}`);
  } catch (error) {
    said.push(`gh-queue: could not read ${dir}: ${String((error as Error)?.message ?? error).split("\n")[0]}`);
  }
}

/**
 * Appends one incident line per pool past the line, and one per session past `SESSION_POINTS` in a ten-minute window, at most once an hour per pool
 * and per session: the ledger already holds the last one, so the check reads the ledger and no state file is kept. A ledger that is not there is
 * nothing to alarm on.
 * @param ledgerPath @param {number} nowMs @returns {string[]} the lines written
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
 * @param entries @param {{ nowMs?: number, limit?: number, fraction?: number }} [where]
 */
export function poolAlarms(entries: LedgerEntry[], { nowMs = Date.now(), limit = POOL_POINTS, fraction = ALARM_FRACTION }: { nowMs?: number; limit?: number; fraction?: number; } = {}): PoolAlarm[] {
  const pools = new Map<string, { account: string; resource: "graphql" | "core"; used: number; byCaller: Map<string, { caller: string; command: string; points: number }> }>();
  for (const entry of entries) {
    const at = Date.parse(entry.time);
    const resource = poolOf(entry);
    const outsidePool = resource === null || !(at > nowMs - HOUR_MS && at <= nowMs);
    if (outsidePool) continue;
    const pool = pools.get(`${entry.account}\t${resource}`) ?? { account: entry.account, resource, used: 0, byCaller: new Map() };
    const caller = callerScript(entry.caller);
    const row = pool.byCaller.get(`${caller}\t${entry.command}`) ?? { caller, command: entry.command, points: 0 };
    row.points += spend(entry);
    pool.used += spend(entry);
    pool.byCaller.set(`${caller}\t${entry.command}`, row);
    pools.set(`${entry.account}\t${resource}`, pool);
  }
  return [...pools.values()].filter((p) => p.used >= limit * fraction)
    .map((p) => ({ account: p.account, resource: p.resource, used: p.used, limit, fraction: p.used / limit,
      top: [...p.byCaller.values()].sort((a, b) => b.points - a.points).slice(0, TOP_IN_ALARM) }))
    .sort((a, b) => `${a.account}/${a.resource}`.localeCompare(`${b.account}/${b.resource}`));
}

/** The incident as ONE ledger line: resource `incident` (it spends no point), the pool in the command, and the callers in the caller field. */
export function alarmLine(alarm: PoolAlarm, nowMs: number): string {
  const callers = alarm.top.map((t) => `${t.caller} [${t.command}] ${t.points}`).join("; ");
  const said = `${alarm.used}/${alarm.limit} ${alarm.resource} points (${Math.round(alarm.fraction * PERCENT)}%) in the last hour; top callers: ${callers}`;
  return [isoOf(nowMs), alarm.account, "incident", "", "0", alarmCommand(alarm.resource), NONE, said.replace(/[\t\n]/g, " "), NONE].join("\t");
}

const alarmCommand = (resource: string) => `${ALARM_COMMAND} ${resource}`;

/**
 * THE SESSIONS THAT SPENT MORE THAN `limit` POINTS IN SOME TEN-MINUTE WINDOW of the last hour, one per account and session, with the top callers of
 * that window. A line is counted at its settled cost (`settle`): a priced call is its movement off the pool's counter, and a line with no counter is its
 * floor of one. A line with no session (`-`, from before the session was kept) is no session and is counted nowhere here.
 * The window is the ten minutes ending at a line's own time, `(end - window, end]`. Exactly `limit` is not over it.
 * @param entries @param {{ nowMs?: number, limit?: number, windowMs?: number }} [where]
 */
export function sessionAlarms(entries: LedgerEntry[], { nowMs = Date.now(), limit = SESSION_POINTS, windowMs = SESSION_WINDOW_MS }: { nowMs?: number; limit?: number; windowMs?: number; } = {}): SessionAlarm[] {
  const sessions = sessionsOf({ entries: settle(entries), nowMs });
  const alarms: SessionAlarm[] = [];
  for (const { account, session, events } of sessions.values()) {
    events.sort((a, b) => a.at - b.at);
    const worst = worstWindow({ account, session, events, limit, windowMs });
    if (worst !== null) alarms.push(worst);
  }
  return alarms.sort((a, b) => `${a.account}/${a.session}`.localeCompare(`${b.account}/${b.session}`));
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
  for (const entry of entries) {
    const at = Date.parse(entry.time);
    if (!entry.sessionId || poolOf(entry) === null || !withinHour(at, nowMs)) continue;
    const key = `${entry.account}\t${entry.sessionId}`;
    const session = sessions.get(key) ?? { account: entry.account, session: entry.sessionId, events: [] };
    session.events.push({ at, caller: callerScript(entry.caller), command: entry.command, points: spend(entry) });
    sessions.set(key, session);
  }
  return sessions;
}

/** A call's points against its pool: the cost the response carried, else ONE (a REST call is one; a GraphQL call with no `rateLimit` is its floor). A conditional request that answered 304 costs none and is counted as one, so a REST reading is an upper bound. */
const spend = (e: LedgerEntry) => (poolOf(e) === null ? 0 : e.cost ?? 1);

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
  let first = 0;
  let sum = 0;
  let worst: SessionAlarm | null = null;
  for (let last = 0; last < events.length; last += 1) {
    sum += events[last].points;
    while (events[first].at <= events[last].at - windowMs) sum -= events[first++].points;
    if (sum <= limit) continue;
    if (worst !== null && sum <= worst.used) continue;
    worst = { account, session, used: sum, endedAt: isoOf(events[last].at), top: topCallersOf(events.slice(first, last + 1)) };
  }
  return worst;
}

/**
 * The window's top callers: each caller's and command's settled spend in the window's events, most points first, at most {@link TOP_IN_ALARM}. PURE.
 * @param events the window's events, each with its caller, command and settled points
 */
function topCallersOf(events: SessionEvent[]): { caller: string; command: string; points: number }[] {
  const byCaller = new Map<string, { caller: string; command: string; points: number }>();
  for (const entry of events) {
    const row = byCaller.get(`${entry.caller}\t${entry.command}`) ?? { caller: entry.caller, command: entry.command, points: 0 };
    row.points += entry.points;
    byCaller.set(`${entry.caller}\t${entry.command}`, row);
  }
  return [...byCaller.values()].sort((a, b) => b.points - a.points).slice(0, TOP_IN_ALARM);
}

/** The session alarm as ONE ledger line: resource `incident`, the command names the rule, the session in the session column, and the callers in the caller field. */
function sessionAlarmLine(alarm: SessionAlarm, nowMs: number): string {
  const callers = alarm.top.map((t) => `${t.caller} [${t.command}] ${t.points}`).join("; ");
  const said = `session ${alarm.session} spent ${alarm.used} points in the ten minutes ending ${alarm.endedAt} (more than ${SESSION_POINTS}); top callers: ${callers}`;
  return [isoOf(nowMs), alarm.account, "incident", "", "0", SESSION_ALARM_COMMAND, NONE, said.replace(/[\t\n]/g, " "), alarm.session].join("\t");
}

const isoOf = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

/**
 * (#1518) THE REFUSED POOL'S `x-ratelimit-remaining`, read the way `plugins/github/wrapper/gh` reads it: the GraphQL probe for a refusal that names GraphQL, else the core one,
 * sent THROUGH `run`, so it goes as the call's own account (`spawnQueued` sets its config dir). `null` when there is no answer. The probe is sent through the
 * caller's runner and not spawned here, so this file keeps its one spawn site (the ratchet, #826).
 */
export function poolLeftOfQueued(run: RunQueued): PoolLeftOf {
  return (call, stderr) => {
    const probe = probeFor(stderr);
    return probe === null ? null : poolFromHeaders(probe, (args) => run(call, args).stdout ?? "")?.remaining ?? null;
  };
}

/**
 * THE GATE'S RETRY: every call whose reset has passed, oldest first, at most `limit` per tick. Nothing here asks GitHub whether the limit
 * is over; the call itself is the question, and a refusal costs nothing.
 * @param dir a queue directory @param {{ nowMs: number, run: RunQueued, limit?: number }} deps
 */
export function retryDue(dir: string, { nowMs, run, poolLeftOf = NO_READING, limit = MAX_RETRIES_PER_TICK }: { nowMs: number; run: RunQueued; poolLeftOf?: PoolLeftOf; limit?: number; }): RetryOutcome[] {
  return dueCalls(readQueue(dir), nowMs).slice(0, limit).map((call) => attemptCall(call, { nowMs, run, poolLeftOf }));
}

/** @returns the entries whose reset has passed at `nowMs`: the gate asks nothing of GitHub to find them */
export const dueCalls = (calls: QueuedCall[], nowMs: number): QueuedCall[] => calls.filter((c) => c.resetAtS * 1000 <= nowMs);

const NO_READING: PoolLeftOf = () => null;

/** @returns every whole entry of a queue directory, oldest first; an absent directory is an empty queue */
export function readQueue(dir: string): QueuedCall[] {
  if (!existsSync(dir)) return [];
  const calls: QueuedCall[] = [];
  for (const name of readdirSync(dir).filter((n) => n.endsWith(".meta"))) {
    const call = readEntry(dir, name.slice(0, -".meta".length));
    if (call !== null) calls.push(call);
  }
  return calls.sort((a, b) => a.queuedAtS - b.queuedAtS || a.id.localeCompare(b.id));
}

/** @returns null for an entry that is not whole (no argv, or a number that is not one): skipped, never guessed at */
function readEntry(dir: string, id: string): QueuedCall | null {
  const argvPath = join(dir, `${id}.argv`);
  if (!existsSync(argvPath)) return null;
  const meta = metaOf(readFileSync(join(dir, `${id}.meta`), "utf8"));
  const [queuedAtS, resetAtS, attempts] = [Number(meta.queuedAt), Number(meta.resetAt), Number(meta.attempts ?? 0)];
  if (![queuedAtS, resetAtS, attempts].every(Number.isFinite)) return null;
  const argv = argvOf(readFileSync(argvPath, "utf8"));
  if (argv.length === 0) return null;
  return { id, dir, argv, then: followUpsOf(dir, id), queuedAtS, resetAtS, attempts,
    kind: meta.kind === "secondary" ? "secondary" : "primary", resource: meta.resource ?? NONE, cwd: meta.cwd ?? "",
    workspace: meta.workspace ?? NONE, session: meta.session ?? NONE };
}

/** The `then` files of one entry, in the order they were attached. */
function followUpsOf(dir: string, id: string): string[][] {
  const prefix = `${id}.then.`;
  return readdirSync(dir).filter((name) => name.startsWith(prefix))
    .sort((a, b) => Number(a.slice(prefix.length)) - Number(b.slice(prefix.length)))
    .map((name) => argvOf(readFileSync(join(dir, name), "utf8")));
}

/** @param text @returns {string[]} NUL-separated arguments; the last NUL ends the final argument and starts none */
const argvOf = (text: string): string[] => (text === "" ? [] : text.replace(/\0$/, "").split("\0"));

/** One due call, made once. A refusal for a rate limit is waited out again; any OTHER failure ends it, since the same call would fail the same way. */
function attemptCall(call: QueuedCall, { nowMs, run, poolLeftOf }: { nowMs: number; run: RunQueued; poolLeftOf: PoolLeftOf; }): RetryOutcome {
  const command = commandOf(call.argv);
  if (nowMs - call.queuedAtS * 1000 > MAX_QUEUED_AGE_MS) {
    failEntry(call, `queued ${new Date(call.queuedAtS * 1000).toISOString()}, more than ${MAX_QUEUED_AGE_MS / HOUR_MS} hours before this retry: a write that old is not made on a guess`);
    return { id: call.id, command, event: "failed", detail: "too old to make" };
  }
  const result = run(call, call.argv);
  if (result.status === 0) {
    const failures = runFollowUps(call, run);
    removeEntry(call.dir, call.id);
    return { id: call.id, command, event: "completed", detail: failures.length === 0 ? `after ${call.attempts + 1} attempt(s)` : `after ${call.attempts + 1} attempt(s); follow-up(s) FAILED: ${failures.join("; ")}` };
  }
  if (result.status !== null && refusalKind(result.stderr) !== null) {
    // (#1518) FILED AS THE POOL READS NOW, as `plugins/github/wrapper/gh` files it: an hourly phrase with calls left is secondary. The pool is read only for an hourly phrase.
    const kind = refusalKind(result.stderr, SECONDARY_REFUSAL.test(result.stderr) ? null : poolLeftOf(call, result.stderr)) ?? call.kind;
    const wait = Math.min(RETRY_CAP_SECONDS, RETRY_BASE_SECONDS * 2 ** (call.attempts + 1));
    requeue({ ...call, kind }, Math.floor(nowMs / 1000) + wait);
    return { id: call.id, command, event: "requeued", detail: `refused again (${firstLine(result.stderr)}); next attempt in ${wait}s` };
  }
  const why = result.status === null ? `no exit status (${firstLine(result.stderr) || "timed out or was killed"}): it may have been sent, so it is not made again` : `exit ${result.status}: ${firstLine(result.stderr)}`;
  failEntry(call, why);
  return { id: call.id, command, event: "failed", detail: why };
}

/** Runs the follow-ups of a call that succeeded; each failure is named and the rest still run. @returns {string[]} the failures */
function runFollowUps(call: QueuedCall, run: RunQueued): string[] {
  const failures: string[] = [];
  for (const step of call.then) {
    const result = run(call, step);
    if (result.status !== 0) failures.push(`${commandOf(step)} (exit ${result.status ?? "none"}: ${firstLine(result.stderr)})`);
  }
  return failures;
}

const firstLine = (text: string) => (text.split("\n").find((line) => line.trim() !== "") ?? "").trim().slice(0, 160);

const commandOf = (argv: string[]) => argv.slice(0, 2).join(" ");

/** Rewrites the meta of a call that was refused again: a later reset and one more attempt; the temp file is renamed into place. */
function requeue(call: QueuedCall, resetAtS: number) {
  const meta = { queuedAt: call.queuedAtS, resetAt: resetAtS, attempts: call.attempts + 1, kind: call.kind, resource: call.resource, cwd: call.cwd, workspace: call.workspace, session: call.session };
  const text = Object.entries(meta).map(([k, v]) => `${k}\t${String(v).replace(/[\t\n]/g, " ")}\n`).join("");
  writeFileSync(join(call.dir, `${call.id}.meta.tmp`), text);
  renameSync(join(call.dir, `${call.id}.meta.tmp`), join(call.dir, `${call.id}.meta`));
}

/** A call that will not be made is KEPT, in `failed/` with the reason beside it: a write a person may still want to read, and never one made on a guess. */
function failEntry(call: QueuedCall, reason: string) {
  const failed = join(call.dir, "failed");
  mkdirSync(failed, { recursive: true });
  writeFileSync(join(failed, `${call.id}.why`), `${reason}\n`);
  for (const name of filesOf(call.dir, call.id).filter((n) => !n.endsWith(".meta"))) renameSync(join(call.dir, name), join(failed, name));
  removeEntry(call.dir, call.id);
}

/** An entry leaves the queue by name, whole: every file of it goes, the `.meta` first so a half-removed one is never read as an entry. */
function removeEntry(dir: string, id: string) {
  rmSync(join(dir, `${id}.meta`), { force: true });
  for (const name of filesOf(dir, id)) rmSync(join(dir, name), { force: true });
}

const filesOf = (dir: string, id: string) => readdirSync(dir).filter((name) => name.startsWith(`${id}.`));

/**
 * @param stderr the stderr the refused `gh` call wrote
 * @param poolLeft the refused pool's `x-ratelimit-remaining`, read the same way `plugins/github/wrapper/gh` reads it (`pool_probe`), or null when no head said
 * @returns what kind of rate limit `gh`'s stderr reports, or null: any other failure is NOT retried.
 * (#1518) an hourly phrase with calls left in its pool is a per-minute refusal, so it is secondary; a pool at zero is primary.
 */
export function refusalKind(stderr: string, poolLeft: number | null = null): RefusalKind | null {
  if (SECONDARY_REFUSAL.test(stderr)) return "secondary";
  if (!PRIMARY_REFUSAL.test(stderr)) return null;
  return poolLeft !== null && poolLeft > 0 ? "secondary" : "primary";
}

/** The 10th field: the verdict's grammar. A tab inside it, or any other shape, is refused rather than read. */
const VERDICT = /^(hit|miss)-([a-z-]+):([0-9a-f]+):([0-9a-f]+):([A-Za-z0-9._-]+)$/;

/** What the cache said about one read: a hit, or a miss and the `why` `read_cache_fresh` gave. */
type Verdict = { outcome: "hit" | "miss"; why: string; argv: string; repository: string };

/** The group of a line with no verdict to read: a line from before the 10th field, or one whose field is not the grammar. */
export const NO_VERDICT = "(no verdict)";

/** @returns null for a field that is not the wrapper's grammar: a line that cannot say is never given an answer */
export function verdictOf(cache: string): Verdict | null {
  const match = VERDICT.exec(cache);
  return match === null ? null : { outcome: match[1] === "hit" ? "hit" : "miss", why: match[2], argv: match[3], repository: match[5] };
}

/** @param path @returns {string} "" for a file that is not there: a ledger with no rollup yet is a ledger */
export const readIfThere = (path: string): string => (existsSync(path) ? readFileSync(path, "utf8") : "");
