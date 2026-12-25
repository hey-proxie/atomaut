#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: ticket:watchdog -- restarts the instance when it is stalled, from outside its event loop (A11-363)
import { pathToFileURL } from "node:url";
import { realpathSync } from "node:fs";
import { uptime } from "node:os";
import { NO_START_MS, noStartForMs } from "./instance-health/no-start.ts";
import { attempt } from "../lib/attempt.ts";
import { REFUSED_EXIT } from "../install/refused-exit.ts";
import { TicketSettingsRefusal } from "./settings/settings-refusal.ts";
import type { TicketSettings } from "./settings/index.types.ts";
import { reportPressure } from "./host-memory/report.ts";
import { liveSampleSeams, takeSample } from "./host-pressure/sample.ts";
import { DEFECT_RESTARTS, hourOf, readRecord, restartsInHour, setUnreadableAside, watchdogPath, withRestart, writeRecord, emptyRecord } from "./instance-health/watchdog-record.ts";
import type { AnsweredHealth, CommandSeams, FillBody, FiguresBody, ErrorWithCause, HealthBody, LineLog, NoneVerdict, Observation, Probe, ProbeOptions, ReadKey, ReadSettings, RestartVerdict, RunVerdict, UnansweredContext, UnansweredProbe, Verdict, WatchdogDependencies } from "./watchdog.types.ts";
import type { HealthFigures } from "./instance-health/health-figures.types.ts";
import type { WatchdogRecord } from "./instance-health/watchdog-record.types.ts";
import { levelLine } from "../lib/level-line.ts";
export { NO_START_MS } from "./instance-health/no-start.ts";

/** Queued runs could start and nothing has started for this long, in ms. Defined with the stall (`no-start.ts`), and still exported from here. */
// eslint-disable-next-line unicorn/no-exports-in-scripts -- the ticket:watchdog command runs this file by path, and other modules and tests import these exports
/** No `fill()` pass has completed for this long, in ms. */
// eslint-disable-next-line unicorn/no-exports-in-scripts -- the ticket:watchdog command runs this file by path, and other modules and tests import these exports
export const NO_FILL_MS = 5 * 60_000;
/** `/api/health` has not answered for this long, in ms. */
// eslint-disable-next-line unicorn/no-exports-in-scripts -- the ticket:watchdog command runs this file by path, and other modules and tests import these exports
export const NO_ANSWER_MS = 30_000;
/** A restart is held back while a run has been starting for less than this, in ms: its agent is not open yet, so a restart in that moment finds nothing of it in herdr. */
// eslint-disable-next-line unicorn/no-exports-in-scripts -- the ticket:watchdog command runs this file by path, and other modules and tests import these exports
export const STARTING_GRACE_MS = 2 * 60_000;
/** A unit that became active less than this long ago, in ms, is still starting: the instance reconciles with herdr before it listens. */
// eslint-disable-next-line unicorn/no-exports-in-scripts -- the ticket:watchdog command runs this file by path, and other modules and tests import these exports
export const ACTIVE_GRACE_MS = 2 * 60_000;
/** How long the watchdog waits for `/api/health`, in ms. */
// eslint-disable-next-line unicorn/no-exports-in-scripts -- the ticket:watchdog command runs this file by path, and other modules and tests import these exports
export const PROBE_MS = NO_ANSWER_MS;

const seconds = (ms: number): string => `${Math.round(ms / 1000)} s`;
const minutes = (ms: number): string => `${(ms / 60_000).toFixed(1)} min`;
const leave = (note: string, unansweredSince: number | null = null): Verdict => ({ act: "none", unansweredSince, note });

/**
 * The restarts that make a defect: a count in the hour `at` is in. PURE.
 *
 * @param record the watchdog's record of its restarts
 * @param at the time, in ms, whose hour is counted
 */
// eslint-disable-next-line unicorn/no-exports-in-scripts -- the ticket:watchdog command runs this file by path, and other modules and tests import these exports
export const restartsThisHour = (record: WatchdogRecord, at: number): number => restartsInHour(record, hourOf(at)).length;

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isNumberOrNull = (value: unknown): boolean => value === null || isNumber(value);
const isObject = <T extends object>(value: T | null | undefined): value is T => typeof value === "object" && value !== null;

/** The answers of an instance that is up and will not let the asker in: unauthorised and forbidden. */
const REFUSALS: ReadonlySet<number> = new Set([401, 403]);

/**
 * The command: `atomaut ticket:watchdog`. A timer (systemd, or launchd on macOS) runs it every minute as a process of its own, so a board whose loop is held cannot hold it.
 *
 * @param argv the arguments after the command, which must be none
 * @param seams the settings reader and the error output, this machine's when left out
 * @returns the exit code
 */
// eslint-disable-next-line unicorn/no-exports-in-scripts -- the ticket:watchdog command runs this file by path, and other modules and tests import these exports
export async function main(argv: string[], seams: CommandSeams = {}): Promise<number> {
  if (argv.length > 0) {
    process.stderr.write("usage: atomaut ticket:watchdog\n");
    return 2;
  }
  return runCommand(seams);
}

/**
 * Writes one line to the log, with the time in front.
 * @param line the line to write
 */
const logWithTime = (line: string) => process.stderr.write(`${new Date().toISOString()} ${line}\n`);

async function runCommand({ readSettings, err: reportError = (line) => process.stderr.write(`${line}\n`) }: CommandSeams): Promise<number> {
  const [{ readTicketSettings }, service, { boardKeyPath, readBoardKey }] = await Promise.all([import("./settings/settings.ts"), import("../install/service.ts"), import("./remote-access/board-key.ts")]);
  const settings = settingsOrRefusal(readSettings ?? readTicketSettings, reportError);
  if (settings === null) return REFUSED_EXIT;
  const dependencies = service.defaultServiceDependencies();
  const key = keyOf(() => readBoardKey(boardKeyPath(settings.stateDir)), logWithTime);
  return exitCodeOf(() => runWatchdog({ now: Date.now, probe: () => probeHealth(settings.port, PROBE_MS, { key }), activeForMs: () => service.activeForMs("instance", dependencies, uptime() * 1000), restart: () => service.restartService("instance", dependencies),
    recordPath: watchdogPath(settings.stateDir), log: logWithTime, sample: () => takeSample(liveSampleSeams()) }));
}

/**
 * `read`'s settings, or null once a settings refusal has been said on `reportError` in one line. Any other error is thrown on.
 * @param read reads the settings
 * @param reportError says a refusal in one line
 */
function settingsOrRefusal(read: ReadSettings, reportError: LineLog): TicketSettings | null {
  try {
    return read();
  } catch (error) {
    return sayRefusal(error, reportError);
  }
}

/**
 * Says a settings refusal on `reportError` in one line and answers null. Any other `error` is thrown on.
 * @param error what the settings read threw
 * @param reportError says a refusal in one line
 */
function sayRefusal(error: unknown, reportError: LineLog): null {
  if (!(error instanceof TicketSettingsRefusal)) throw error;
  reportError(`atomaut ticket:watchdog: ${error.message.split("\n", 1)[0]}`);
  return null;
}

async function exitCodeOf(run: RunVerdict): Promise<number> {
  try {
    await run();
    return 0;
  } catch {
    return 1;
  }
}

/**
 * The board's key, or null when it cannot be read (said as an error): the watchdog still asks, and a refusal is not a restart.
 *
 * @param read reads the board's key from its file, and throws when it cannot
 * @param log writes one line to the watchdog's log
 */
function keyOf(read: ReadKey, log: LineLog): string | null {
  try {
    return read();
  } catch (error) {
    log(`ERROR watchdog: the board's key cannot be read, so /api/health will refuse it: ${String((error as Error)?.message ?? error).split("\n", 1)[0]}`);
    return null;
  }
}

/**
 * `/api/health` of the instance on `port`, waiting at most `timeoutMs`, asked with the board's `key` (the route answers only to it). Never throws.
 *
 * @param port the port the instance listens on
 * @param timeoutMs how long to wait for the answer, in ms
 * @param options the fetch to ask with, and the board's key
 * @param options.fetchImpl the fetch that asks; the global one by default
 * @param options.key the board's key, sent as the route's token; null sends none
 */
// eslint-disable-next-line unicorn/no-exports-in-scripts -- the ticket:watchdog command runs this file by path, and other modules and tests import these exports
export async function probeHealth(port: number, timeoutMs: number, options: ProbeOptions = {}): Promise<Probe> {
  const { fetchImpl = fetch, key = null } = options;
  try {
    const response = await fetchImpl(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(timeoutMs), ...(key === null ? {} : { headers: { "x-ticket-token": key } }) });
    return await probeOfResponse(response);
  } catch (error) {
    return { kind: "unanswered", why: whyOf(error, timeoutMs) };
  }
}

async function probeOfResponse(response: Response): Promise<Probe> {
  if (REFUSALS.has(response.status)) return { kind: "refused", why: `it answered ${response.status}` };
  if (!response.ok) return { kind: "unanswered", why: `it answered ${response.status}` };
  return answerOf(await response.json() as HealthBody | null);
}

/**
 * What the body of an answered `/api/health` says: the answer when its figures are figures with a readable age, and an unanswered verdict otherwise. Figures that are there but not
 * figures are not an answer: read as healthy, they would hold back every restart (A11-363 review). The figures are as old as the snapshot: figures with no readable age could be any
 * age, and read as fresh they would hold back a restart. An instance from before the figures sends neither.
 *
 * @param body the body as `response.json()` answered it
 */
function answerOf(body: HealthBody | null): Probe {
  const figures = body?.figures ?? null;
  if (figures !== null && !isHealthFigures(figures)) return { kind: "unanswered", why: "it answered with figures the watchdog cannot read" };
  const age = body?.boardSnapshotAgeMs;
  if (figures !== null && !isNumber(age)) return { kind: "unanswered", why: "it answered figures without a readable snapshot age" };
  return { kind: "answered", health: { boardSnapshotAgeMs: isNumber(age) ? age : 0, figures } };
}

/**
 * Why the probe got no answer: a timeout is named with the wait it ran out, and anything else as what it said.
 *
 * @param error what the fetch threw
 * @param timeoutMs how long the probe waited
 */
function whyOf(error: unknown, timeoutMs: number): string {
  const cause = (error as ErrorWithCause).cause?.code;
  return (error as Error)?.name === "TimeoutError" ? `no answer within ${seconds(timeoutMs)}` : `${cause ?? String((error as Error)?.message ?? error)}`;
}

/** Whether `value` has every figure `judgeFigures` reads, each a finite number (or null where the figure may be absent). PURE. */
// eslint-disable-next-line unicorn/no-exports-in-scripts -- the ticket:watchdog command runs this file by path, and other modules and tests import these exports
export function isHealthFigures(value: unknown): value is HealthFigures {
  const figures = value as FiguresBody | null;
  if (typeof figures !== "object" || figures === null || !isNumber(figures.uptimeMs)) return false;
  const { fill, runs } = figures;
  if (!isObject(fill) || !isObject(runs) || !hasReadableFill(fill)) return false;
  return hasReadableOptionalRuns(runs) && isNumberOrNull(runs.sinceLastStartMs) && isNumber(runs.startable) && isNumber(runs.freeSlots) && isNumber(runs.starting) && isNumberOrNull(runs.oldestStartingMs);
}

/** Whether the `fill` figure has the number and the field `judgeFigures` reads from it (HEY-49). PURE. */
function hasReadableFill(fill: FillBody): boolean {
  return isNumberOrNull(fill.sinceLastCompletedMs) && fill.lastEarlyReturn !== undefined;
}

/** Whether the figures of `runs` that an older instance leaves out (`startableForMs`, `queued`) are numbers when they are there (HEY-49). PURE. */
function hasReadableOptionalRuns(runs: Record<string, unknown>): boolean {
  return (runs.startableForMs === undefined || isNumberOrNull(runs.startableForMs)) && (runs.queued === undefined || isNumber(runs.queued));
}

/**
 * One run of the watchdog: look, decide, and restart when it should. Returns what it decided. THROWS when the restart is refused (after saying so).
 * A restart keeps the runs running: the workers live in herdr's own service, and the instance takes back their panes when it starts.
 *
 * @param dependencies the clock, the probe, the unit's age, the restart, the record's path and the log
 */
// eslint-disable-next-line unicorn/no-exports-in-scripts -- the ticket:watchdog command runs this file by path, and other modules and tests import these exports
export async function runWatchdog(dependencies: WatchdogDependencies): Promise<Verdict> {
  const { now } = dependencies;
  await reportPressure(dependencies);
  const record = recordOf(dependencies);
  const probedAt = now();
  const probe = await dependencies.probe();
  const verdict = decide({ probe, probedAt, now: now(), unansweredSince: record.unansweredSince, activeForMs: dependencies.activeForMs() });
  if (verdict.act === "none") noteLeft(dependencies, record, verdict);
  else restartFor(dependencies, record, verdict);
  return verdict;
}

function noteLeft(dependencies: WatchdogDependencies, record: WatchdogRecord, verdict: NoneVerdict): void {
  if (verdict.unansweredSince !== record.unansweredSince) writeRecord(dependencies.recordPath, { ...record, unansweredSince: verdict.unansweredSince });
  if (verdict.note !== "healthy") dependencies.log(`watchdog: no restart: ${verdict.note}`);
}

function restartFor(dependencies: WatchdogDependencies, record: WatchdogRecord, verdict: RestartVerdict): void {
  const { now, recordPath, log } = dependencies;
  const at = now();
  const next = withRestart(record, { at, reason: verdict.reason, detail: verdict.detail });
  const thisHour = restartsThisHour(next, at);
  log(`watchdog: restarting the instance (${verdict.reason}): ${verdict.detail}. Restart ${next.count} in all, ${thisHour} this hour`);
  restartOrThrow(dependencies, log);
  writeRecord(recordPath, next);
  if (thisHour > DEFECT_RESTARTS) log(`watchdog: ${thisHour} restarts this hour, so the board asks for a defect ticket for the hour`);
}

function restartOrThrow(dependencies: WatchdogDependencies, log: WatchdogDependencies["log"]): void {
  const restarted = attempt(() => dependencies.restart());
  if (restarted.ok) {
    return;
  }

  log(`ERROR watchdog: the restart was refused: ${String((restarted.error as Error)?.message ?? restarted.error)}`);
  throw restarted.error;
}

/**
 * What to do about what was seen. PURE. A stopped instance is not a stalled one, so one that is not running is left alone. A refusal is an answer: a live instance that refuses the watchdog is never restarted for it.
 *
 * @param given what the watchdog saw this minute
 * @param given.probe the answer of `/api/health`, or why it gave none
 * @param given.probedAt when the probe was asked, in ms
 * @param given.now the time of this look, in ms
 * @param given.unansweredSince when `/api/health` first went unanswered, or null
 * @param given.activeForMs how long the instance's unit has been active, in ms, or null when it is not running
 */
// eslint-disable-next-line unicorn/no-exports-in-scripts -- the ticket:watchdog command runs this file by path, and other modules and tests import these exports
export function decide({ probe, probedAt, now, unansweredSince, activeForMs }: Observation): Verdict {
  if (activeForMs === null) return leave("the instance is not running, so there is nothing to restart");
  if (probe.kind === "refused") return leave(`the instance answered but refused the watchdog (${probe.why}), so it is alive and is not restarted; its figures cannot be read until the watchdog is let in`);
  if (probe.kind === "unanswered") return unansweredVerdict(probe, { probedAt, now, unansweredSince, activeForMs });
  if (probe.health.figures === null) return leave("the instance answers and has posted no figures yet");
  return judgeFigures({ ...probe.health, figures: probe.health.figures });
}

function unansweredVerdict(probe: UnansweredProbe, { probedAt, now, unansweredSince, activeForMs }: UnansweredContext): Verdict {
  if (activeForMs < ACTIVE_GRACE_MS) return leave(levelLine(`the instance became active ${seconds(activeForMs)} ago and is still starting (${probe.why})`, "info"));
  const since = unansweredSince === null ? probedAt : unansweredSince;
  if (now - since < NO_ANSWER_MS) return leave(`/api/health did not answer (${probe.why}); asked again next time`, since);
  return { act: "restart", reason: "no-answer", detail: `/api/health has not answered for ${seconds(now - since)} (${probe.why})` };
}

/**
 * The restart the figures call for, or none. PURE. The figures freeze while the board's thread is held, so the snapshot's age is added to every time-since figure. A figure with no pass yet is as old as the instance, so a young instance is not restarted for it. A restart does not mend a hold the board sets on purpose: it only drops the hold.
 *
 * @param health what `/api/health` answered: the snapshot's age and the figures
 */
function judgeFigures(health: AnsweredHealth): Verdict {
  const { figures, boardSnapshotAgeMs: age } = health;
  const fillAge = fillAgeOf(figures, age);
  const stalled = noStartForMs(figures.runs, figures.uptimeMs);
  const startAge = stalled === null ? null : stalled + age;
  const reason = fillAge > NO_FILL_MS ? "no-fill" as const : (startAge !== null && startAge > NO_START_MS ? "no-start" as const : null);
  if (reason === null) return leave(waitingNote(figures, age) ?? "healthy");
  return holdVerdictOf(figures, age, reason) ?? restartVerdict(figures, age, reason);
}

function fillAgeOf(figures: HealthFigures, age: number): number {
  return (figures.fill.sinceLastCompletedMs ?? figures.uptimeMs) + age;
}

function holdVerdictOf(figures: HealthFigures, age: number, reason: "no-fill" | "no-start"): Verdict | null {
  const holding = startingHold(figures, age);
  if (holding !== null) return leave(`would restart (${reason}), but ${holding}`);
  const onPurpose = boardHold(figures);
  if (reason === "no-start" && onPurpose !== null) return leave(`would restart (no-start), but the board holds starts on purpose: ${onPurpose}`);
  return null;
}

function restartVerdict(figures: HealthFigures, age: number, reason: "no-fill" | "no-start"): Verdict {
  if (reason === "no-fill") {
    const early = figures.fill.lastEarlyReturn;
    return { act: "restart", reason, detail: `no fill() pass has completed for ${minutes(fillAgeOf(figures, age))}${early === null ? "" : `; the last returned early: ${early.reason}`}` };
  }
  return { act: "restart", reason, detail: stallDetail(figures.runs, sinceStartMs(figures, age), age) };
}

/** Ms since a run last started, as old as the instance when none has, and as old as the snapshot's `age` on top: what `figures` say of the time nothing has started. PURE. */
function sinceStartMs(figures: HealthFigures, age: number): number {
  return Math.min(figures.runs.sinceLastStartMs ?? Infinity, figures.uptimeMs) + age;
}

/** The `no-start` restart's detail of `runs`: the queued runs, how long they have been startable (`startableForMs`, plus the snapshot's `age`; an instance from before HEY-49 does not say), the free slots and `sinceStartMs`. PURE. */
function stallDetail(runs: HealthFigures["runs"], sinceStartMs: number, age: number): string {
  const { startable, freeSlots, startableForMs } = runs;
  const queued = `${startable} queued run${startable === 1 ? "" : "s"}`;
  const could = startableForMs === undefined || startableForMs === null ? "could start" : `${startable === 1 ? "has" : "have"} been startable for ${minutes(startableForMs + age)}`;
  return `${queued} ${could}, ${freeSlots} slot${freeSlots === 1 ? " is" : "s are"} free, and nothing has started for ${minutes(sinceStartMs)}`;
}

/** Why the watchdog leaves alone a board whose queued runs all wait and nothing has started for over `NO_START_MS` (`figures`, aged by the snapshot's `age`), or null (HEY-49). PURE. */
function waitingNote(figures: HealthFigures, age: number): string | null {
  const sinceStart = sinceStartMs(figures, age);
  if (!isOnlyWaitingRuns(figures) || sinceStart <= NO_START_MS) return null;
  const { queued = 0, freeSlots } = figures.runs;
  return `would not restart (no-start): ${queued} queued run${queued === 1 ? " waits" : "s wait"} and none could start (each waits on a blocker, its files, a read or a hold), ${freeSlots} slot${freeSlots === 1 ? " is" : "s are"} free, and nothing has started for ${minutes(sinceStart)}`;
}

/** Whether the `figures` say queued runs wait while slots are free and none could start, and the board holds nothing on purpose (HEY-49). PURE. */
function isOnlyWaitingRuns(figures: HealthFigures): boolean {
  const { queued = 0, startable, freeSlots } = figures.runs;
  return queued > 0 && startable === 0 && freeSlots > 0 && boardHold(figures) === null;
}

/**
 * What a stall of the figures costs the restart: the runs still starting, which it waits for. PURE.
 *
 * @param figures the health figures
 * @param figures.runs the run figures, which say how many runs are starting
 * @param age how old the snapshot is, in ms
 */
function startingHold({ runs }: HealthFigures, age: number): string | null {
  if (runs.starting === 0 || runs.oldestStartingMs === null || runs.oldestStartingMs + age >= STARTING_GRACE_MS) return null;
  return `${runs.starting} run${runs.starting === 1 ? " is" : "s are"} still starting`;
}

/**
 * Why the board starts nothing on purpose, as its figures say, or null: a figure that is missing (an instance from before it), empty or not a string reads as no hold. PURE.
 *
 * @param figures the health figures
 * @param figures.runs the run figures, which carry the board's hold
 */
function boardHold({ runs }: HealthFigures): string | null {
  const holding: unknown = runs.holding;
  return typeof holding === "string" && holding !== "" ? holding : null;
}

/**
 * The record on disk. One that cannot be read is NOT written over: it is set aside beside itself and said as an error, and the watchdog starts a record of its own, since its job is the restart. What it held is kept for
 * a person, and the board's header and `doctor` say a record could not be read until a new one has a restart in it.
 *
 * @param dependencies the record's path, the clock and the log
 * @param dependencies.recordPath where the record is kept
 * @param dependencies.now the clock, in ms
 * @param dependencies.log writes one line to the log
 */
function recordOf({ recordPath, now, log }: Pick<WatchdogDependencies, "recordPath" | "now" | "log">): WatchdogRecord {
  try {
    return readRecord(recordPath);
  } catch (error) {
    reportUnreadableRecord(error, { recordPath, now, log });
    return emptyRecord();
  }
}

function reportUnreadableRecord(error: unknown, { recordPath, now, log }: Pick<WatchdogDependencies, "recordPath" | "now" | "log">): void {
  const aside = setUnreadableAside(recordPath, now());
  log(`ERROR watchdog: ${String((error as Error)?.message ?? error).split("\n", 1)[0]}; ${aside === null ? "it could not be moved aside either" : `it is kept as ${aside}`}, and restarts are counted from none`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  process.exitCode = await main(process.argv.slice(2));
}
