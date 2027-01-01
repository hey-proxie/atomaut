/**
 * What a run has on disk and running is written down before it starts, and removed when it ends. A run that crashed is cleaned up by the next `atomaut eval` command.
 */
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import { processStart } from "../../messaging/listen/listener-lock.ts";
import { endGroup } from "./processes.ts";
import type { LiveRecord, OpenRun, ProcessGroup } from "./run.types.ts";

/** Every folder a run works in carries this, so a damaged record removes nothing else. */
export const WORK_PREFIX = "atomaut-eval-";
const LIVE_FILE = "live.json";
const OWNER_ONLY = 0o700;

export const runsDirectory = (stateDirectory: string): string => join(stateDirectory, "evals", "runs");

/**
 * Writes the record of this run in `runFolder`, before it starts anything.
 * @param runFolder where this run's results are kept
 * @param folders the folders it works in
 */
export function openLiveRun(runFolder: string, folders: readonly string[]): OpenRun["live"] {
  mkdirSync(runFolder, { recursive: true, mode: OWNER_ONLY });
  const groups: ProcessGroup[] = [];
  const save = () => writeRecord(runFolder, { pid: process.pid, start: processStart(process.pid), folders, groups });
  save();
  const add = (group: ProcessGroup) => { groups.push(group); save(); };
  return { add, close: () => forget(runFolder, folders) };
}

/** Replaces the run's `record` in `runFolder` in one move, so a crash never leaves half of one. */
function writeRecord(runFolder: string, record: LiveRecord): void {
  const path = join(runFolder, LIVE_FILE);
  writeFileSync(`${path}.new`, JSON.stringify(record), { mode: 0o600 });
  renameSync(`${path}.new`, path);
}

/** Removes the `folders` a run worked in, then its record in `runFolder`. */
function forget(runFolder: string, folders: readonly string[]): void {
  for (const folder of folders) removeTree(folder);
  rmSync(join(runFolder, LIVE_FILE), { force: true });
  if (readdirSync(runFolder).length === 0) rmdirSync(runFolder);
}

/**
 * Removes `folder` with everything in it, also what a builder made unwritable.
 * @param folder a folder a run worked in
 */
export function removeTree(folder: string): void {
  try {
    rmSync(folder, { recursive: true, force: true });
  } catch {
    makeWritable(folder);
    rmSync(folder, { recursive: true, force: true });
  }
}

/** Gives the owner every right on `folder` and the folders under it. A link is never followed. */
function makeWritable(folder: string): void {
  if (!lstatSync(folder).isDirectory()) return;
  chmodSync(folder, OWNER_ONLY);
  for (const name of readdirSync(folder)) makeWritable(join(folder, name));
}

/** Whether the process `pid` is still the one that started at `start`, and not a later one given its number. */
const isSameProcess = (pid: number, start: string | null): boolean => isAlive(pid) && (start === null || processStart(pid) === start);

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Whether `pgid` is still the run's group: its leader is the one that started at `start`. A group with no leader is left alone, since its number may be another's by now. */
const isRunsGroup = ({ pgid, start }: ProcessGroup): boolean => start !== null && isSameProcess(pgid, start);

/**
 * Ends the processes and removes the folders of each run under `stateDirectory` whose command is gone, and answers what it removed.
 * @param stateDirectory the board's state directory
 */
export function sweepCrashedRuns(stateDirectory: string): string[] {
  const runs = runsDirectory(stateDirectory);
  if (!existsSync(runs)) return [];
  return readdirSync(runs).flatMap((id) => sweptRun(join(runs, id), id));
}

/**
 * Ends the processes and removes the folders of the run recorded in `runFolder` when its command is gone, and answers what it removed.
 * @param runFolder where the run's record is
 * @param id what the answer calls the run
 */
export function sweptRun(runFolder: string, id: string): string[] {
  const path = join(runFolder, LIVE_FILE);
  if (!existsSync(path)) return [];
  const { pid, start, folders, groups } = JSON.parse(readFileSync(path, "utf8")) as LiveRecord;
  if (isSameProcess(pid, start)) return [];
  const running = groups.filter(isRunsGroup);
  for (const { pgid } of running) endGroup(pgid);
  const own = folders.filter((each) => basename(each).startsWith(WORK_PREFIX));
  forget(runFolder, own);
  return [`removed what the crashed run ${id} left`];
}
