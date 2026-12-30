// @ts-check
/**
 * `atomaut ticket:run-log <KEY>` and `atomaut ticket:run-log --kind=<kind>`: print the events of the board's run logs, of one ticket or of one kind over every ticket (HEY-613).
 *
 * A run cannot ask the board for a log, and not every host has `sqlite3` to read its database with. It reads the saved queue as `ticket:card` does, so it calls no route, needs no board key and writes nothing. Exit 0 with the events, or with none that
 * match; exit 1 for a ticket with no log, or a host, queue file or database that cannot be read; exit 2 for wrong arguments.
 */
import { existsSync } from "node:fs";

import { queueFileOf } from "../../install/instance-queue.ts";
import { flagValue, nameOf, refuseUnknownFlags } from "../../lib/cli-flags.ts";
import { RUN_EVENT_KINDS } from "../after-merge/observe/spec-parsing/windowed-specs.ts";
import { ISO_TIME } from "../after-merge/verify.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { RunEventKind } from "../queue/run-log.types.ts";
import { readQueueAt } from "../queue-store/read.ts";
import { writtenForm } from "../queue-store/written-form.ts";
import { hostSettingsOf } from "../worktree-command.ts";
import type { RunLogQuery, RunLogResult, TicketEvent, WrittenEvent } from "./run-log-command.types.ts";

const USAGE = "usage: atomaut ticket:run-log <KEY> [--kind=<kind>] [--since=<ISO time>] [--json]\n       atomaut ticket:run-log --kind=<kind> [--since=<ISO time>] [--json]";

const VALUE_FLAGS = ["--kind=", "--since="];

/** A date and time that names no zone. */
const ZONELESS = /T[\d:.]+$/;

/**
 * The command as `atomaut ticket:run-log` runs it, on the words `argv`: an unknown flag is refused, then its result is printed.
 * @param argv the command line's arguments, after the command's name
 */
export function runCommand(argv: string[]): void {
  refuseUnknownFlags(["--json", ...VALUE_FLAGS], { entry: new URL("../../commands/ticket-mode/run-log-cli.ts", import.meta.url).href, command: "atomaut ticket:run-log" });
  print(main(argv));
}

/**
 * Run the command on its arguments, for the board the environment names. A board that cannot be read is said to be that: it is never a log with nothing in it.
 * @param argv the command line's arguments, after the command's name
 * @param environment the environment the board's host file is named in
 */
export function main(argv: readonly string[], environment: NodeJS.ProcessEnv = process.env): RunLogResult {
  const query = queryOf(argv);
  return typeof query === "string" ? { code: 2, out: query, refused: true } : readAndAnswer(query, environment);
}

/** The answer to `query` from the board `environment` names, or why that board cannot be read. */
function readAndAnswer(query: RunLogQuery, environment: NodeJS.ProcessEnv): RunLogResult {
  try {
    return answerTo(query, boardQueue(environment));
  } catch (error) {
    return { code: 1, out: `ticket:run-log: ${(error as Error).message}`, refused: true };
  }
}

/** What `argv` asks for, or the refusal of it: the usage, with what is wrong where that is more than the form. PURE. */
function queryOf(argv: readonly string[]): RunLogQuery | string {
  const keys = argv.filter((argument) => !argument.startsWith("-"));
  const kind = flagValue(argv, "kind");
  const isOneTarget = keys.length === 1 || (keys.length === 0 && kind !== undefined);
  if (!isOneTarget || !areFlagsWellFormed(argv)) return USAGE;
  if (kind !== undefined && !isKind(kind)) return `${USAGE}\nunknown kind ${JSON.stringify(kind)}: a log holds ${RUN_EVENT_KINDS.join(", ")}`;
  const time = flagValue(argv, "since");
  const since = time === undefined ? undefined : timeOf(time);
  if (since === null) return `${USAGE}\n--since takes an ISO time such as 2026-12-27T00:00:00Z, not ${JSON.stringify(time)}`;
  return { key: keys[0], kind, since, isJson: argv.includes("--json") };
}

/** Whether each flag of `argv` is `--json` or one of {@link VALUE_FLAGS} with its `=`, and none is given twice. PURE. */
function areFlagsWellFormed(argv: readonly string[]): boolean {
  const flags = argv.filter((argument) => argument.startsWith("-"));
  return flags.every((flag) => isKnownFlag(flag)) && new Set(flags.map((flag) => nameOf(flag))).size === flags.length;
}

const isKnownFlag = (flag: string): boolean => flag === "--json" || VALUE_FLAGS.some((prefix) => flag.startsWith(prefix));

const isKind = (kind: string): kind is RunEventKind => (RUN_EVENT_KINDS as readonly string[]).includes(kind);

/** The time `text` names, in ms since the epoch, or null when it is no ISO time. One with no zone is UTC, as the times printed are, and not this host's local time. PURE. */
function timeOf(text: string): number | null {
  const time = ISO_TIME.test(text) ? Date.parse(ZONELESS.test(text) ? `${text}Z` : text) : NaN;
  return Number.isFinite(time) ? time : null;
}

/**
 * The queue of the board the environment names. THROWS when there is no queue file, which a reader of cards takes for an empty board: here it would be said to hold no event.
 * @param environment the environment the board's host file is named in
 */
function boardQueue(environment: NodeJS.ProcessEnv): Queue {
  const settings = hostSettingsOf(environment);
  const path = queueFileOf(settings);
  if (!existsSync(path)) throw new Error(`the board's queue file ${path} is not there, so no run log was read`);
  return readQueueAt(path, settings.max);
}

/** The answer to `query` from the logs `queue` keeps: the events that match, oldest first. PURE. */
function answerTo(query: RunLogQuery, queue: Queue): RunLogResult {
  const { key, kind, since = -Infinity } = query;
  const logs = Object.entries(queue.runLog ?? {}).filter(([ticket]) => key === undefined || ticket === key);
  if (key !== undefined && logs.length === 0) return { code: 1, out: `${key}: no run log on this board`, refused: true };
  const events = logs.flatMap(([ticket, log]) => log.map((event): TicketEvent => ({ key: ticket, event })))
    .filter(({ event }) => (kind === undefined || event.kind === kind) && event.at >= since)
    .toSorted((a, b) => a.event.at - b.event.at);
  return { code: 0, out: query.isJson ? asJson(events) : asText(events) };
}

const asJson = (events: readonly TicketEvent[]): string => JSON.stringify({ events: events.map(({ key, event }) => ({ key, ...event, at: new Date(event.at).toISOString() })) }, writtenForm);

/** A line for each of `events`, or that none matched. PURE. */
const asText = (events: readonly TicketEvent[]): string => (events.length === 0 ? "no event matched" : events.map((each) => lineOf(each)).join("\n"));

/** The ticket `key`, the time and kind of `event`, then every other field of it, each value as JSON so that the event is one line. PURE. */
function lineOf({ key, event }: TicketEvent): string {
  const { at, kind, ...fields } = JSON.parse(JSON.stringify(event, writtenForm)) as WrittenEvent;
  const said = Object.entries(fields).map(([name, value]) => `${name}=${JSON.stringify(value)}`);
  return [key, new Date(at).toISOString(), kind, ...said].join(" ");
}

/** Print the command's `result`, and set its exit code. */
function print(result: RunLogResult): void {
  (result.refused ? process.stderr : process.stdout).write(`${result.out}\n`);
  process.exitCode = result.code;
}
