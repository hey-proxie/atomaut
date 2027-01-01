/**
 * What the recorder on the board's host does (HEY-660): it opens the board's inspector, profiles its threads beside the hold watcher's own profile, and closes it. It is asked one line at a time
 * (`open`, `cut <segment>`, `pid`, `close`) and answers each with one JSON line. `record.ts` is its command.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { readBoardClients } from "../../../src/mcp/board/board-client.ts";
import { readQueue } from "../../../src/mcp/board/board-reads.ts";
import { loopMinutesPath } from "../../../src/ticket-mode/instance-health/loop-minutes.ts";
import { isLive } from "../../../src/ticket-mode/queue/queue-entries-and-outcomes.ts";
import { readTicketSettings } from "../../../src/ticket-mode/settings/host-file-reading.ts";
import { closeInspector, inspect, startProfiles, stopProfiles } from "./inspector.ts";
import type { Inspection } from "./inspector.types.ts";
import type { Command, RecorderOptions, Recording } from "./record.types.ts";

const KEYS = 8;
const COMMANDS: ReadonlyMap<string, Command> = new Map<string, Command>([["open", (recording) => open(recording)], ["cut", (recording, name) => cut(recording, name)], ["close", (recording) => close(recording)]]);

/** A recorder with `options`, which has opened nothing yet. */
export function recordingOf(options: RecorderOptions): Recording {
  return { options, folder: join(options.out, new Date().toISOString().replaceAll(":", "-")), inspection: null };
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
  const [word, name] = line.split(" ", 2);
  const command = COMMANDS.get(word);
  return command === undefined ? { pid: boardPid(recording.options) } : command(recording, name);
}

/** Opens the inspector of the board's process and starts its profiles, noting it in `recording`. */
async function open(recording: Recording): Promise<object> {
  const pid = boardPid(recording.options);
  mkdirSync(join(recording.folder, "calls"), { recursive: true });
  recording.inspection?.disconnect();
  const inspection = await inspect(pid, recording.options.port);
  Object.assign(recording, { inspection });
  await startProfiles(inspection);
  writeFileSync(join(recording.folder, "board.json"), JSON.stringify({ pid, root: toolOf(pid) }));
  return { folder: recording.folder, pid, keys: await ticketKeys() };
}

/** Writes the profiles of `recording`'s stretch that ends now as segment `name`, and starts the next. */
async function cut(recording: Recording, name: string): Promise<object> {
  const pid = boardPid(recording.options);
  await segment(recording.inspection as Inspection, join(recording.folder, `profile-${name}.json`));
  return { pid };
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

/** Ends `recording`'s profiles and closes the inspector, when one is open. */
export async function close(recording: Recording): Promise<object> {
  const { inspection, folder, options } = recording;
  if (inspection === null) return { isClosed: true };
  Object.assign(recording, { inspection: null });
  await segment(inspection, join(folder, "profile-last.json"));
  await closeInspector(inspection, options.port);
  keepMinutes(folder);
  return { isClosed: true };
}

/** Copies the board's minutes into `folder`. A board under a minute old has written none. */
function keepMinutes(folder: string): void {
  const minutes = loopMinutesPath(readTicketSettings(process.env).stateDir);
  if (existsSync(minutes)) copyFileSync(minutes, join(folder, "loop-minutes.jsonl"));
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
  return [...entries.filter(isLive), ...entries.filter(({ status }) => status === "queued")].map(({ key }) => key).slice(0, KEYS);
}
