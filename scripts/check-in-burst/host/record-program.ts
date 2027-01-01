/**
 * What the recorder on the board's host does (HEY-660): it samples what the board says of itself (`figures.ts`), or, on a second board process only, opens its inspector, profiles its threads and closes it. It is asked one line at a time
 * (`open`, `cut <segment>`, `save <timings>`, `pid`, `close`) and answers each with one JSON line. `record.ts` is its command.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { readBoardClients } from "../../../src/mcp/board/board-client.ts";
import { readHealth, readQueue } from "../../../src/mcp/board/board-reads.ts";
import type { ViewEntry } from "../../../src/ticket-mode/board-view/view-types-and-filters.ts";
import { loopMinutesPath } from "../../../src/ticket-mode/instance-health/loop-minutes.ts";
import { LIVE } from "../../../src/ticket-mode/queue/queue-entries-and-outcomes.ts";
import type { Phase } from "../../../src/ticket-mode/queue/queue-entries-and-outcomes/queue-entry/run.types.ts";
import { readTicketSettings } from "../../../src/ticket-mode/settings/host-file-reading.ts";
import { closeInspector, inspect, isListening, startProfiles, stopProfiles } from "./inspector.ts";
import type { Inspection } from "./inspector.types.ts";
import type { Command, RecorderOptions, Recording } from "./record.types.ts";
import { startSampling } from "./sampling.ts";

const KEYS = 8;
const MS_PER_SECOND = 1000;
const JOURNAL_BYTES = 67_108_864;
/** How long a board that is restarting has to answer again, and how often it is asked. */
const UP_MS = 60_000;
const UP_POLL_MS = 1000;
const COMMANDS: ReadonlyMap<string, Command> = new Map<string, Command>([["open", (recording) => open(recording)], ["cut", (recording, name) => cut(recording, name)], ["save", (recording, timings) => save(recording, timings)], ["close", (recording) => close(recording)]]);

/** A recorder with `options`, which has opened nothing yet. */
export function recordingOf(options: RecorderOptions): Recording {
  return { options, folder: join(options.out, new Date().toISOString().replaceAll(":", "-")), inspection: null, sampling: null, startedAt: Date.now() };
}

/** The answer of `recording` to one `line`; a failure is an answer too. */
export async function answerTo(recording: Recording, line: string): Promise<object> {
  try {
    return await obeyed(recording, line);
  } catch (error) {
    return { error: String((error as Error).message) };
  }
}

/** Does what `line` asks of `recording`; any other word asks for the board's process. */
async function obeyed(recording: Recording, line: string): Promise<object> {
  const [word] = line.split(" ", 1);
  const command = COMMANDS.get(word);
  return command === undefined ? { pid: await upBoard(recording.options) } : command(recording, line.slice(word.length + 1));
}

/** Starts measuring the board's process, noting it in `recording`. */
async function open(recording: Recording): Promise<object> {
  const pid = await upBoard(recording.options);
  mkdirSync(join(recording.folder, "calls"), { recursive: true });
  await measure(recording, pid);
  writeFileSync(join(recording.folder, "board.json"), JSON.stringify({ pid, root: toolOf(pid) }));
  return { folder: recording.folder, pid, keys: await ticketKeys() };
}

/** Samples the board of `recording`, or when it is to be inspected, profiles its process `pid`. */
async function measure(recording: Recording, pid: number): Promise<void> {
  if (!recording.options.isInspected) return sample(recording);
  requireSecondBoard(recording.options);
  recording.inspection?.disconnect();
  const inspection = await inspect(pid, recording.options.port);
  Object.assign(recording, { inspection });
  await startProfiles(inspection);
}

function sample(recording: Recording): void {
  if (recording.sampling !== null) return;
  Object.assign(recording, { sampling: startSampling(join(recording.folder, "figures.jsonl")) });
}

/** THROWS unless `pid` names a process outside the live board's `unit`: an open inspector lets any process of the host drive its board (a Decision of HEY-660). */
function requireSecondBoard({ pid, unit }: RecorderOptions): void {
  if (pid !== undefined && !isOfUnit(pid, unit)) return;
  throw new Error("the inspector is not opened on the live board: run with --no-inspector");
}

/** Whether the process `pid` runs in the control group of `unit`. */
function isOfUnit(pid: string, unit: string): boolean {
  return readFileSync(`/proc/${pid}/cgroup`, "utf8").split("\n").some((line) => line.endsWith(`/${unit}`));
}

/** Writes the profiles of `recording`'s stretch that ends now as segment `name`, and starts the next. */
async function cut(recording: Recording, name: string): Promise<object> {
  if (recording.inspection !== null) await segment(recording.inspection, join(recording.folder, `profile-${name}.json`));
  return { pid: await upBoard(recording.options) };
}

/** Writes the caller's `timings` so far into a run's `folder`. */
async function save({ folder }: Recording, timings: string): Promise<object> {
  writeFileSync(join(folder, "caller.json"), timings);
  return {};
}

/** Writes the profiles of `inspection` to `path` and starts the next. A process that changed gives none, which is said. */
async function segment(inspection: Inspection, path: string): Promise<void> {
  try {
    await written(inspection, path);
  } catch (error) {
    process.stderr.write(`no profile for ${path}: ${String((error as Error).message)}\n`);
  }
}

async function written(inspection: Inspection, path: string): Promise<void> {
  writeFileSync(path, JSON.stringify(await stopProfiles(inspection)));
  await startProfiles(inspection);
}

/** Ends `recording`'s samples, or its profiles, closing the inspector when one is open. */
export async function close(recording: Recording): Promise<object> {
  await recording.sampling?.stop();
  Object.assign(recording, { sampling: null });
  const { inspection, folder, options } = recording;
  if (inspection === null) return { isClosed: true };
  await segment(inspection, join(folder, "profile-last.json"));
  await shut(inspection, options);
  Object.assign(recording, { inspection: null });
  return { isClosed: true };
}

/** Closes, through `inspection`, the inspector of the board of `options`. One that ended with its board's process needs nothing, and a new board is not signalled for it. */
async function shut(inspection: Inspection, options: RecorderOptions): Promise<void> {
  const open = await reachable(inspection, options);
  if (open !== null) await closeInspector(open, options.port);
}

/** `inspection`, or when its connection has ended a new one to the inspector of the board of `options` still open, or null when none is. */
async function reachable(inspection: Inspection, options: RecorderOptions): Promise<Inspection | null> {
  try {
    await inspection.targets[0].post("Runtime.evaluate", { expression: "1" });
    return inspection;
  } catch {
    return reopened(options);
  }
}

async function reopened(options: RecorderOptions): Promise<Inspection | null> {
  return await isListening(options.port) ? inspect(boardPid(options), options.port) : null;
}

/** Keeps in the folder of a `recording` what the board wrote of the run, once its bursts are over: its minutes, and the hold watcher's lines of its journal. */
export function keepRecords(recording: Recording): void {
  keepMinutes(recording);
  keepHoldLines(recording);
}

/** A board under a minute old has written no minute into the `folder`'s source. */
function keepMinutes({ folder }: Recording): void {
  const minutes = loopMinutesPath(readTicketSettings(process.env).stateDir);
  if (existsSync(minutes)) copyFileSync(minutes, join(folder, "loop-minutes.jsonl"));
}

/** Writes into `folder` the lines the watcher of `options`'s unit wrote since `startedAt`: each names a hold of the board thread and what ran in it. */
function keepHoldLines({ folder, options, startedAt }: Recording): void {
  try {
    const journal = execFileSync("journalctl", ["--user", "-u", options.unit, `--since=@${Math.floor(startedAt / MS_PER_SECOND)}`, "-o", "short-unix", "--no-pager"], { encoding: "utf8", maxBuffer: JOURNAL_BYTES });
    writeFileSync(join(folder, "holds.log"), journal.split("\n").filter((line) => line.includes("the board thread was held")).join("\n"));
  } catch (error) {
    process.stderr.write(`the board's journal could not be read: ${String((error as Error).message)}\n`);
  }
}

/**
 * The process of the board that `options` name, once it answers, asked until the time `until`. A signal before Node has set its handler would end a board that has just started, and one that is restarting has no process for a while.
 */
async function upBoard(options: RecorderOptions, until = Date.now() + UP_MS): Promise<number> {
  try {
    return await answeringBoard(options);
  } catch (error) {
    return askedAgain(error as Error, options, until);
  }
}

/** Asks for the board of `options` again after a pause, or past `until` throws the `error` it gave. */
async function askedAgain(error: Error, options: RecorderOptions, until: number): Promise<number> {
  if (Date.now() > until) throw error;
  await sleep(UP_POLL_MS);
  return upBoard(options, until);
}

async function answeringBoard(options: RecorderOptions): Promise<number> {
  const pid = boardPid(options);
  await readHealth(readBoardClients().board);
  return pid;
}

/** The board's process now: the child that runs the board, of the launcher named by `pid` or by `unit`. A signal to anything else could end it. */
function boardPid({ pid, unit }: RecorderOptions): number {
  const launcher = Number(pid ?? execFileSync("systemctl", ["--user", "show", "-p", "MainPID", "--value", unit], { encoding: "utf8" }).trim());
  const board = childrenOf(launcher).find((child) => programOf(child) !== undefined);
  if (board !== undefined) return board;
  throw new Error(`process ${launcher} runs no board`);
}

function childrenOf(pid: number): number[] {
  if (pid <= 0) return [];
  return readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8").split(" ").filter(Boolean).map(Number);
}

/** The program the board of `pid` runs as: `ticket:serve` is a launcher, which starts it as its child. */
function programOf(pid: number): string | undefined {
  return readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").find((word) => word.endsWith("/commands/ticket-mode/server-cli.ts"));
}

/** The folder of the tool the board of `pid` runs, whose files its profile names. */
function toolOf(pid: number): string {
  return realpathSync(programOf(pid) as string).split("/src/commands/", 1)[0];
}

/** The keys the `ticket` reads ask for: of the live runs, then of the queued ones. */
async function ticketKeys(): Promise<string[]> {
  const { entries } = await readQueue(readBoardClients().board);
  return keysOf(entries);
}

/** The keys of the live runs among `entries`, then of the queued ones, as many as a burst reads. PURE. */
export function keysOf(entries: readonly ViewEntry[]): string[] {
  return [...entries.filter(({ phase }) => LIVE.has(phase as Phase)), ...entries.filter(({ phase }) => phase === "queued")].map(({ ticket }) => ticket.key).slice(0, KEYS);
}
