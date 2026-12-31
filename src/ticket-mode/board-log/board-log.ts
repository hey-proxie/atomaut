// @ts-check
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { agentOrgHome } from "../../install/paths.ts";
import type { BoardLogAsk, BoardLogLine, BoardLogRead, FileLines, LogDependencies } from "./board-log.types.ts";
import { kindsOf } from "./board-log-kinds.ts";
import type { LogUnit } from "./board-log-kinds.types.ts";

/** A read of the log that could not be made: its message names the command or file, and why. */
export class LogReadFailureError extends Error {
  override name = "LogReadFailureError";
}

/** The most lines one read takes: of the journal in all, or of each launchd file. A day of both units on the agents host is about 8 600 lines, of which the watchdog timer's routine is half. */
export const JOURNAL_LINES = 20_000;
export const FILE_LINES = 5000;
const RUN_TIMEOUT_MS = 10_000;
const RUN_MAX_BUFFER = 64 * 1024 * 1024;

/** The units the board reads its own log from, old-named and new: the journal keeps the history a host wrote before its units took the tool's name. */
const UNITS: Readonly<Record<string, LogUnit>> = {
  "atomaut-instance.service": "instance", "agent-org-instance.service": "instance",
  "atomaut-watchdog.service": "watchdog", "agent-org-watchdog.service": "watchdog",
};

/** The instance's own prefix (`pool-state.ts`'s `log`), and the ISO time the watchdog's `log` puts first (`watchdog.ts`). */
const INSTANCE_PREFIX = /^ticket:serve: /;
const LEADING_ISO = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z) /;

/** systemd's lines that say only that the watchdog's timer ran, under either name: the old-named unit's history is in the journal too. The timer writes them a minute apart, so they are left out or they would crowd out the lines that say something. */
const TIMER_ROUTINE = /^(?:(?:Starting|Finished) (?:atomaut|agent-org)-watchdog\.service\b|(?:atomaut|agent-org)-watchdog\.service: Consumed )/;

/** The first line of `text` that says something. PURE. */
const firstLine = (text: string): string => text.split("\n").map((line) => line.trim()).find((line) => line !== "") ?? "";

/**
 * The `journalctl` arguments that choose what is read: both units, after `sinceMs`. These name the read in its `source`. PURE.
 * @param sinceMs the time the lines are read after, in milliseconds
 */
const journalWindow = (sinceMs: number): string[] => ["--user", ...Object.keys(UNITS).flatMap((unit) => ["-u", unit]), "--since", `@${Math.floor(sinceMs / 1000)}`];

/**
 * `text` with its unit's own prefix taken off: the instance's `ticket:serve: `, the watchdog's leading ISO time. PURE.
 * @param unit the unit the line is of
 * @param text the line as the log holds it
 */
const ownText = (unit: LogUnit, text: string): string => (text.replace(unit === "instance" ? INSTANCE_PREFIX : LEADING_ISO, ""));

/**
 * The board's own log lines after `ask.sinceMs` (a line with no time is kept), of `ask.kind` when one is named, newest last. THROWS {@link LogReadFailureError} when the log cannot be read.
 * The board reads its own log because the MCP server has no host access of its own, and the route answers a failed read as a 502, never as an empty log.
 * @param ask what to read: the lines after `sinceMs`, and the kind named, if any
 * @param dependencies the platform, the journal and file readers, and the agent-org home
 */
export async function readBoardLog(ask: BoardLogAsk, dependencies: LogDependencies = defaultLogDependencies()): Promise<BoardLogRead> {
  if (dependencies.platform !== "linux" && dependencies.platform !== "darwin") throw new LogReadFailureError(`the board's log is read from systemd's journal or launchd's log files, and this machine is ${dependencies.platform}`);
  const read = dependencies.platform === "linux" ? await journalLines(ask.sinceMs, dependencies) : launchdLines(dependencies);
  const lines = read.lines.filter(({ at, kinds }) => (at === null || at > ask.sinceMs) && (ask.kind === undefined || kinds.includes(ask.kind)));
  return { ...read, lines, unknownTimes: lines.filter(({ at }) => at === null).length };
}

/**
 * The lines of the launchd log files: the watchdog's in time order, then the instance's, whose lines have no time, in the file's order, so the instance's newest line is last. Where either file held more than
 * {@link FILE_LINES}, the read is cut, and reaches back to the oldest watchdog line read. A file that is not there has no lines.
 * @param dependencies the platform, the file reader, and the agent-org home
 */
function launchdLines(dependencies: LogDependencies): Omit<BoardLogRead, "unknownTimes"> {
  const logs = join(agentOrgHome(dependencies.env, dependencies.home), "logs");
  const [watchdog, instance] = (["watchdog", "instance"] as const).map((unit) => fileLines(unit, dependencies.read(join(logs, `${unit}.log`)) ?? ""));
  const timed = watchdog.lines.toSorted((one, two) => (one.at ?? 0) - (two.at ?? 0));
  const cut = watchdog.more || instance.more ? { limit: FILE_LINES, reachesBackTo: timed[0]?.at ?? null } : null;
  return { lines: [...timed, ...instance.lines], source: `${join(logs, "instance.log")} and watchdog.log (the last ${FILE_LINES} lines of each)`, cut };
}

/**
 * A launchd log file's last {@link FILE_LINES} lines as `unit`'s, and whether it held more. A watchdog line's time is its leading ISO time. An instance line has no time of its own: it is answered with null, counted under unknownTimes, and since cannot be applied to it. PURE.
 * @param unit the unit the file's lines are of
 * @param text the file's text
 */
function fileLines(unit: LogUnit, text: string): FileLines {
  const all = text.split("\n").filter((line) => line.trim() !== "");
  const tail = all.slice(-FILE_LINES);
  const lines = tail.map((raw) => {
    const stamped = unit === "watchdog" ? LEADING_ISO.exec(raw) : null;
    return lineOf(unit, stamped === null ? null : Date.parse(stamped[1]), raw);
  });
  return { lines, more: all.length > tail.length };
}

/**
 * A line of `unit` at `at` from its raw text. PURE.
 * @param unit the unit the line is of
 * @param at the line's time, in milliseconds, or null when its log does not say
 * @param raw the line as the log holds it
 */
function lineOf(unit: LogUnit, at: number | null, raw: string): BoardLogLine {
  const text = ownText(unit, raw.trimEnd());
  return { at, unit, kinds: kindsOf(unit, text), text };
}

/**
 * The lines of the user journal after `sinceMs`. THROWS {@link LogReadFailureError} naming the command when `journalctl` fails.
 * @param sinceMs the time the lines are read after, in milliseconds
 * @param dependencies the platform, the journal reader, and the agent-org home
 */
async function journalLines(sinceMs: number, dependencies: LogDependencies): Promise<Omit<BoardLogRead, "unknownTimes">> {
  const commandArguments = journalArguments(sinceMs);
  const source = `journalctl ${journalWindow(sinceMs).join(" ")}`;
  const output = await journalOutput(commandArguments, source, dependencies);
  return journalRead(journalRecords(output), source);
}

async function journalOutput(commandArguments: readonly string[], source: string, dependencies: LogDependencies): Promise<string> {
  try {
    return await dependencies.journal(commandArguments);
  } catch (error) {
    throw new LogReadFailureError(`${source}: ${firstLine(String((error as Error)?.message ?? error)) || "it failed with no message"}`);
  }
}

function journalRead(records: readonly Readonly<Record<string, unknown>>[], source: string): Omit<BoardLogRead, "unknownTimes"> {
  const lines = records.map(journalLine).filter((line): line is BoardLogLine => line !== null);
  const oldest = Number(records[0]?.__REALTIME_TIMESTAMP);
  return { lines, source, cut: records.length < JOURNAL_LINES ? null : { limit: JOURNAL_LINES, reachesBackTo: Number.isFinite(oldest) ? Math.floor(oldest / 1000) : null } };
}

/**
 * The `journalctl` arguments that read both units after `sinceMs`, newest {@link JOURNAL_LINES} at most, as JSON of the fields used. Only the fields used are asked for, so a day of both units is a few MB and not the 12 MB of every field. PURE.
 * @param sinceMs the time the lines are read after, in milliseconds
 */
export function journalArguments(sinceMs: number): string[] {
  return [...journalWindow(sinceMs), "-n", String(JOURNAL_LINES), "-o", "json", "--output-fields=MESSAGE,USER_UNIT,UNIT,_SYSTEMD_USER_UNIT", "--no-pager"];
}

/**
 * One record of `journalctl -o json` as a line, or null for a record of no unit read here, with no message, or of the timer's routine. USER_UNIT names the unit of systemd's own lines about it, since _SYSTEMD_USER_UNIT is then init.scope. PURE.
 * @param record the record, its fields as journald gives them
 */
export function journalLine(record: Readonly<Record<string, unknown>>): BoardLogLine | null {
  const named = fieldText(record.USER_UNIT) ?? fieldText(record.UNIT) ?? fieldText(record._SYSTEMD_USER_UNIT);
  const unit = named === null ? undefined : UNITS[named];
  const message = fieldText(record.MESSAGE);
  if (unit === undefined || message === null || TIMER_ROUTINE.test(message)) return null;
  const micros = Number(record.__REALTIME_TIMESTAMP);
  return lineOf(unit, Number.isFinite(micros) ? Math.floor(micros / 1000) : null, message);
}

/**
 * A journal field's text: journald stores a message that is not valid UTF-8 text as an array of bytes. Null for a field that is neither. PURE.
 * @param value the field as journald gives it
 */
function fieldText(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && value.every((byte) => Number.isSafeInteger(byte))) return Buffer.from(value as number[]).toString("utf8");
  return null;
}

/**
 * The JSON records of `journalctl`'s output, one a line; a line that is not a JSON object (`-- No entries --`) is passed over. PURE.
 * @param output what `journalctl` printed
 */
function journalRecords(output: string): Readonly<Record<string, unknown>>[] {
  return output.split("\n").flatMap((text) => (text.startsWith("{") ? parseJournalRecord(text) : []));
}

function parseJournalRecord(text: string): Readonly<Record<string, unknown>>[] {
  try {
    return [JSON.parse(text) as Readonly<Record<string, unknown>>];
  } catch {
    return [];
  }
}

/** This machine's platform, `journalctl`, files and home. */
export function defaultLogDependencies(): LogDependencies {
  return { platform: process.platform, journal: journalctl, read: readOrNull, home: homedir(), env: process.env };
}

/**
 * A log file's text, or null when there is no such file. A file that is there and cannot be read THROWS {@link LogReadFailureError} naming it: an unreadable log is not an empty one.
 * @param path the log file's path
 */
function readOrNull(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new LogReadFailureError(`${path}: ${String((error as Error)?.message ?? error)}`);
  }
}

/**
 * `journalctl` run with `commandArguments`, its stdout answered; a failure throws its first line of stderr, else its message. It runs asynchronously, so the board thread waits on no program.
 * @param commandArguments the arguments to `journalctl`
 */
function journalctl(commandArguments: readonly string[]): Promise<string> {
  return new Promise((done, fail) => {
    execFile("journalctl", [...commandArguments], { encoding: "utf8", timeout: RUN_TIMEOUT_MS, maxBuffer: RUN_MAX_BUFFER }, (error, stdout, stderr) => {
      if (error === null) return done(stdout);
      fail(new Error(firstLine(stderr) || error.message));
    });
  });
}
