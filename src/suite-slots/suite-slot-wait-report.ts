// @ts-check
/**
 * library: what a run that waits for a slot says while it waits, and the record it keeps for the board to read (HEY-244). `src/suite-slots/suite-slots.ts` (a command run in a slot) and `src/suite-slots/suite-slot-hold.ts` (the calling
 * process) both report their wait this way, and `suite-slots.ts` re-exports it.
 */
import { readFileSync } from "node:fs";

import { IDLE_MS } from "./idle-holder.ts";
import { isSameRun } from "./run-of-process.ts";
import type { RunIdentity } from "./run-of-process.types.ts";
import { clearWaiting, lockFileOf, recordWaiting, runUnitOfProcess } from "./suite-slot-record.ts";
import type { HeldByInput, WaitingMessageInput, WaitReport, WaitReportOptions } from "./suite-slot-wait-report.types.ts";

const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;

/**
 * The report of a wait for the `slots` in `slotDir` on the clock `now`, written with `write` at the first `say` and then once every `reportMs`. The first `say` also writes `waiting-<pid>` in `slotDir`, with `label`:
 * who waits and since when, which the board reads to name the holder of a slot that a run has waited for too long (HEY-244).
 */
export function waitReport({ slotDir, slots, write, reportMs, now, label = "" }: WaitReportOptions): WaitReport {
  const began = now();
  let reportedAt: number | null = null;
  const say = () => {
    if (reportedAt !== null && now() - reportedAt < reportMs) return;
    if (reportedAt === null) recordWaiting({ dir: slotDir, pid: process.pid, began, label, write });
    write(waitingMessage({ slotDir, slots, waited: now() - began, now: now(), waiter: { label, unit: runUnitOfProcess(process.pid) } }));
    reportedAt = now();
  };
  return { say, waited: () => (reportedAt === null ? null : now() - began), taken: () => { if (reportedAt !== null) clearWaiting(slotDir, process.pid); } };
}

/** What a queued run prints: which of the `slots` in `slotDir` are held, by what, and how long it has waited (`waited`), at the time `now`, to the run `waiter`. */
function waitingMessage({ slotDir, slots, waited, now, waiter }: WaitingMessageInput): string {
  const held = Array.from({ length: slots }, (_, index) => `  ${describeSlot(slotDir, index, now)}${ownRunMark(slotDir, index, waiter)}`).join("\n");
  const idle = `A holder that does nothing for ${IDLE_MS / MS_PER_SECOND / SECONDS_PER_MINUTE} minutes is ended.`;
  return `suite-slots: all ${slots} slots for a full test suite on this host are held; waiting for one (waited ${span(waited)}). ${idle}\n${held}\n`;
}

/** `ms` as `4m12s`. */
export function span(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / MS_PER_SECOND));
  return `${Math.floor(seconds / SECONDS_PER_MINUTE)}m${String(seconds % SECONDS_PER_MINUTE).padStart(2, "0")}s`;
}

/**
 * Who holds slot `index` of `directory` at the time `now`, as the holder recorded it. The record is informational: the LOCK is the truth. A pid that cannot be seen from here is said to be so, and the label is
 * still shown: the holder may be in another pid namespace (a reviewer's sandbox hides the host's processes, and the host's from it), or the record is a dead holder's and the
 * one that has just taken the slot has not written its own.
 */
export function describeSlot(directory: string, index: number, now: number): string {
  const [pid, since, label] = recordOf(directory, index).trim().split("\t", 3);
  if (!label) return `slot ${index}: held (no live record of by whom)`;
  return heldBy({ index, pid, label, age: span(now - Number(since)) });
}

/** What follows slot `index` of `directory` in what `waiter` is told, when the holder recorded there is of its own run; else nothing. */
export function ownRunMark(directory: string, index: number, waiter: RunIdentity): string {
  const [pid, , label] = recordOf(directory, index).trim().split("\t", 3);
  if (!label) return "";
  const holder = { label, unit: runUnitOfProcess(Number(pid), waiter.procDirectory) };
  return isSameRun(waiter, holder) ? ": this is your own run" : "";
}

/** The text slot `index` of `directory` holds: none is a held slot whose holder has not written one yet (or one held by a plain `flock`), said as such. */
function recordOf(directory: string, index: number): string {
  try {
    return readFileSync(lockFileOf(directory, index), "utf8");
  } catch {
    return "";
  }
}

/** What is said of slot `index`, whose record says the process `pid` took it `age` ago as `label`. */
function heldBy({ index, pid, label, age }: HeldByInput): string {
  if (isAlive(Number(pid))) return `slot ${index}: pid ${pid}, \`${label}\`, running ${age}`;
  return `slot ${index}: held, last recorded ${age} ago for \`${label}\` (pid ${pid} is not visible from here)`;
}

/** Whether a process with the id `pid` exists. */
function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}
