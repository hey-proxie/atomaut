// @ts-check
import { uptime } from "node:os";

import { REFUSED_EXIT } from "../install/refused-exit.ts";
import { attempt } from "../lib/attempt.ts";
import { levelLine } from "../lib/text/level-line.ts";
import { reportPressure } from "./host-memory/report.ts";
import { liveSampleSeams, takeSample } from "./host-pressure/sample.ts";
import { DEFECT_RESTARTS, emptyRecord, hourOf, readRecord, restartsInHour, setUnreadableAside, watchdogPath, withRestart, writeRecord } from "./instance-health/watchdog-record.ts";
import type { WatchdogRecord } from "./instance-health/watchdog-record.types.ts";
import type { TicketSettings } from "./settings/index.types.ts";
import { TicketSettingsRefusal } from "./settings/settings-refusal.ts";
import type { CommandSeams, LineLog, NoneVerdict, Observation, ReadKey, ReadSettings, RestartVerdict, RunVerdict, UnansweredContext, UnansweredProbe, Verdict, WatchdogDependencies } from "./watchdog.types.ts";
import { judgeFigures, leave } from "./watchdog/figures-verdict.ts";
import { probeHealth, seconds } from "./watchdog/probe.ts";

/** Queued runs could start and nothing has started for this long, in ms. Defined with the stall (`no-start.ts`), and still exported from here. */
export { NO_START_MS } from "./instance-health/no-start.ts";

/** `/api/health` has not answered for this long, in ms. */
export const NO_ANSWER_MS = 30_000;

/** A unit that became active less than this long ago, in ms, is still starting: the instance reconciles with herdr before it listens. */
export const ACTIVE_GRACE_MS = 2 * 60_000;

/** How long the watchdog waits for `/api/health`, in ms. */
export const PROBE_MS = NO_ANSWER_MS;

/**
 * The restarts that make a defect: a count in the hour `at` is in. PURE.
 *
 * @param record the watchdog's record of its restarts
 * @param at the time, in ms, whose hour is counted
 */
export const restartsThisHour = (record: WatchdogRecord, at: number): number => restartsInHour(record, hourOf(at)).length;

/**
 * The command: `atomaut ticket:watchdog`. A timer (systemd, or launchd on macOS) runs it every minute as a process of its own, so a board whose loop is held cannot hold it.
 *
 * @param argv the arguments after the command, which must be none
 * @param seams the settings reader and the error output, this machine's when left out
 * @returns the exit code
 */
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
  const [{ readTicketSettings }, service, { boardKeyPath, readBoardKey }] = await Promise.all([import("./settings/host-file-reading.ts"), import("../install/service.ts"), import("./remote-access/board-key.ts")]);
  const settings = settingsOrRefusal(readSettings ?? readTicketSettings, reportError);
  if (settings === null) return REFUSED_EXIT;
  const dependencies = service.defaultServiceDependencies();
  const key = keyOf(() => readBoardKey(boardKeyPath(settings.stateDir)), logWithTime);
  return exitCodeOf(() => runWatchdog({ now: Date.now, probe: () => probeHealth(settings.port, PROBE_MS, { key: key ?? undefined }), activeForMs: () => service.activeForMs("instance", dependencies, uptime() * 1000), restart: () => service.restartService("instance", dependencies),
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
 * One run of the watchdog: look, decide, and restart when it should. Returns what it decided. THROWS when the restart is refused (after saying so).
 * A restart keeps the runs running: the workers live in herdr's own service, and the instance takes back their panes when it starts.
 *
 * @param dependencies the clock, the probe, the unit's age, the restart, the record's path and the log
 */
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
