/**
 * THE LISTENER'S SINGLE-INSTANCE LOCK (a11ign/a11ign#2907), kept apart from `listen.ts`, which exports it on. A lock that outlives its holder must not lock the host out: the file names
 * the pid and the process's start time, so after a crash or a reboot that gave the pid to somebody else the lock is recognised as stale and taken over.
 */
import { closeSync, mkdirSync, openSync, readFileSync, unlinkSync, writeSync } from "node:fs";
import { dirname } from "node:path";

import { attempt } from "../../lib/attempt.ts";
import type { HeldLock, LockFailure, LockHolder, LockOptions, LockOwner, LockTaker, Processes } from "./listener-lock.types.ts";

const LOCK_FILE_MODE = 0o600;
const STATE_DIRECTORY_MODE = 0o700;
/** Field 22 of `/proc/<pid>/stat` is the start time. Everything up to the command's closing parenthesis is skipped, since a command may hold spaces, so the
 * array begins at field 3 (the state) and field 22 is index 22 - 3 = 19. It was 20, which is field 23, the virtual size: a different number that passed every test that injects it. */
const START_TIME_FIELD = 19;

/** The lock is held by a live listener. `holder` is its pid. */
export class ListenerLockHeldError extends Error {
  holder: number;

  /** `path` is the lock file, `holder` the pid it names, and `options` the error behind this one, when there is one. */
  constructor(path: string, holder: number, options?: ErrorOptions) {
    super(`another messaging:listen is running here (pid ${holder}, lock ${path}): one listener per bot; stop it first`, options);
    this.name = "ListenerLockHeldError";
    this.holder = holder;
  }
}

/**
 * Takes the lock at `path` or throws `ListenerLockHeldError`. Created exclusively (`wx`), so two instances starting together cannot both succeed on a
 * fresh file; a stale file is removed and the exclusive create tried once more. Two instances racing for the SAME stale file are the
 * one gap, and Telegram's 409 is what closes it. `pid`, `exists` and `startOf` stand in for this process and the kernel in a test.
 */
export function acquireLock(path: string, { pid = process.pid, exists = isPidRunning, startOf = processStart }: LockOptions = {}): HeldLock {
  mkdirSync(dirname(path), { recursive: true, mode: STATE_DIRECTORY_MODE });
  for (const turn of [1, 2]) {
    if (tryToTake(path, { turn, pid }, { exists, startOf })) return { path, release: () => releaseLock(path, pid) };
  }
  throw new Error(`${path}: unreachable`);
}

/** One turn at the lock at `path` for `taker`: true when taken, false when a stale file was cleared for the next turn. `processes` answer about its holder. */
function tryToTake(path: string, taker: LockTaker, processes: Processes): boolean {
  const written = attempt(() => writeLockFile(path, { pid: taker.pid, startOf: processes.startOf }));
  if (!written.ok) clearStaleLock(path, { error: written.error, turn: taker.turn }, processes);
  return written.ok;
}

/** Creates the file at `path`, which must not exist, naming `owner`. */
function writeLockFile(path: string, owner: LockOwner): void {
  const descriptor = openSync(path, "wx", LOCK_FILE_MODE);
  try {
    writeSync(descriptor, `${owner.pid} ${owner.startOf(owner.pid) ?? ""}\n`);
  } finally {
    closeSync(descriptor);
  }
}

/** After a create of `path` that failed: removes a stale file so the next turn can try, and throws when `failure` is not a lock in the way, its holder lives, or this was the last turn. `processes` judge the holder. */
function clearStaleLock(path: string, failure: LockFailure, processes: Processes): void {
  const { error, turn } = failure;
  if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  const holder = readLock(path);
  if (holder !== null && isHolderLive(holder, processes)) throw new ListenerLockHeldError(path, holder.pid);
  if (turn === 2) throw new Error(`${path}: could not take the lock after clearing a stale one`, { cause: error });
  unlinkSync(path);
}

/** Who the lock file at `path` names, or null when it names nobody readable. */
function readLock(path: string): LockHolder | null {
  const text = lockText(path);
  if (text === null) return null;
  const [pidText, start = null] = text.trim().split(" ", 2);
  const pid = Number(pidText);
  return Number.isSafeInteger(pid) && pid > 0 ? { pid, start } : null;
}

/** What the file at `path` holds; null when there is none. */
function lockText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** Removes the lock at `path` only while it is still `pid`'s: a successor's is not ours to delete. */
function releaseLock(path: string, pid: number) {
  if (readLock(path)?.pid === pid) unlinkSync(path);
}

/** When the process `pid` started, as the kernel counts it; null where the kernel does not say (not Linux, or no such process), and then the pid alone decides. */
export function processStart(pid: number): string | null {
  const stat = attempt(() => readFileSync(`/proc/${pid}/stat`, "utf8"));
  return stat.ok ? stat.value.slice(stat.value.lastIndexOf(")") + 2).split(" ", 20)[START_TIME_FIELD] ?? null : null;
}

/** Whether a process with this `pid` exists; one we may not signal still exists. */
function isPidRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Whether the process `holder` names is still the one that wrote the lock, as `processes` see it: a start time that differs means the pid was handed to a different process since. */
function isHolderLive(holder: LockHolder, processes: Processes): boolean {
  if (!processes.exists(holder.pid)) return false;
  const current = processes.startOf(holder.pid);
  return holder.start === null || current === null || holder.start === current;
}
