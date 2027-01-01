/**
 * What the two ceiling files (`suite-slot-ceiling.e2e.test.ts` and `suite-slot-ceiling-command.e2e.test.ts`) share: their environment, their waits, what they read of a slot directory, and the teardown of what they started.
 */
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { OVERRUNS_LOG } from "../../suite-slots/suite-slot-record/slot-folder.ts";
import { SLOT_DIR_ENV, SLOT_ENV } from "../../suite-slots/suite-slots-program.ts";
import { noBoard } from "../suite-slots/suite-board.test.support.ts";
import type { Condition, FreshDirectory } from "./slot-ceiling.test.support.types.ts";
import { lockFreedWithin } from "./slot-lock.test.support.ts";

/** How long a case waits for what should happen. */
export const LIMIT_MS = 10_000;
/** A loop that ends by itself after about a minute (600 rounds of 0.1 s): a worker that is killed runs no `after` hook, and what it started must still end. */
export const LOOP = "n=0; while [ $n -lt 600 ]; do sleep 0.1; n=$((n+1)); done";

/**
 * A shell script that waits for `file`, a shell word, to exist. It gives up after `rounds` of 0.02 s, about a minute, with a status that is not 0: the test that would write the file may be gone (HEY-596).
 */
export const waitsFor = (file: string, rounds = 3000): string => `n=0; until [ -e "${file}" ] || [ $n -ge ${rounds} ]; do sleep 0.02; n=$((n+1)); done; [ -e "${file}" ]`;

/**
 * Send `SIGKILL` to what `started` holds, to the process group each of them leads, and to every process of the slot directories under `root`, wherever its parent is now. A group needs no `/proc` to be found
 * (HEY-596), so a child of a `detached` run is ended on a Mac too.
 * `proc` is where the processes are searched.
 */
export function killAll(started: readonly ChildProcess[], root: string, proc = "/proc"): void {
  for (const child of started) killWithGroup(child);
  for (const pid of processesUnder(root, proc)) killIfThere(pid);
}

/** `child`, then the group it leads: one that was not spawned `detached` leads none, and a group that does not exist is ignored. */
function killWithGroup(child: ChildProcess): void {
  child.kill("SIGKILL");
  if (child.pid !== undefined) killIfThere(-child.pid);
}

/** The pid of every process whose environment names a slot directory under `root`: the children of this file's runs, wherever their parents are now. None where there is no `proc` to read. */
function processesUnder(root: string, proc: string): number[] {
  if (!existsSync(proc)) return [];
  const entry = `${SLOT_DIR_ENV}=${root}`;
  return readdirSync(proc).filter((name) => /^\d+$/.test(name) && Number(name) !== process.pid
    && readFileText(join(proc, name, "environ")).split("\0").some((line) => line === entry || line.startsWith(`${entry}/`))).map(Number);
}

/** The text of `path`, or nothing for a process that has ended or is another user's. */
function readFileText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

/** Send `SIGKILL` to `pid`, or to the group of a negative one, which may have ended on its own since it was listed. */
export function killIfThere(pid: number): void {
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    return;
  }
}

/** Makes a new empty directory called `name` under `root`, a different one at each call. */
export function freshIn(root: string): FreshDirectory {
  let counter = 0;
  return (name) => {
    counter += 1;
    const directory = join(root, `${name}-${counter}`);
    mkdirSync(directory, { recursive: true });
    return directory;
  };
}

/** The environment of a ticket's run on this host that shares the slot directory `directory`: no `CI`, not already inside a slot, and with a lease where no board listens. */
export const environment = (directory: string): NodeJS.ProcessEnv => ({ ...process.env, ...noBoard(), CI: undefined, [SLOT_ENV]: undefined, ATOMAUT_TICKET: "HEY-TEST", [SLOT_DIR_ENV]: directory });

export const pause = (ms: number): Promise<unknown> => new Promise((done) => setTimeout(done, ms));

/** Wait until `isSatisfied`, and fail naming `what` when it has not after `limitMs`. */
export const until = async (what: string, isSatisfied: Condition, limitMs: number = LIMIT_MS): Promise<void> => {
  const stop = Date.now() + limitMs;
  while (!isSatisfied()) {
    assert.ok(Date.now() < stop, `timed out waiting for ${what}`);
    await pause(10);
  }
};

/** The `file` that `/proc` has for `pid`, empty for a process that has ended. */
export const procText = (pid: number | string, file: string): string => {
  try {
    return readFileSync(`/proc/${pid}/${file}`, "utf8");
  } catch {
    return "";
  }
};

export const isGone = (pid: number): boolean => /^$|\) Z /.test(procText(pid, "stat"));
/** Wait until the process `pid` is gone, as {@link until} does with `what` and `limitMs`. The failure also says what `/proc` still shows of it: its stat line (state, parent, group) and its command line. */
export const untilGone = async (what: string, pid: number, limitMs: number = LIMIT_MS): Promise<void> => {
  try {
    await until(what, () => isGone(pid), limitMs);
  } catch (error) {
    const commandLine = procText(pid, "cmdline").replaceAll("\0", " ").trim();
    throw new Error(`${(error as Error).message}; stat: ${procText(pid, "stat").trim()}; command line: ${commandLine}`, { cause: error });
  }
};
export const slotLock = (directory: string): string => join(directory, "slot-0.lock");
/** Wait until slot 0 of `directory` is free, and fail when it is not after {@link LIMIT_MS}. */
export const freed = async (directory: string): Promise<void> => assert.ok(await lockFreedWithin(slotLock(directory), LIMIT_MS / 1000), "timed out waiting for the slot to be free");
export const pidIn = (file: string): number => Number(readFileSync(file, "utf8"));

/** The lines of `overruns.log` in `directory`, one array of fields each. */
export function overruns(directory: string): string[][] {
  return logRows(directory, OVERRUNS_LOG);
}

/** The lines of the log `name` in `directory`, one array of fields each; none when it was never written. */
export function logRows(directory: string, name: string): string[][] {
  const log = join(directory, name);
  return existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => line.split("\t")) : [];
}
