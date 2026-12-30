// @ts-check
/**
 * library: what a run that waits for a slot says while it waits, and the record it keeps for the board to read (HEY-244). `src/suite-slots/suite-slots.ts` (a command run in a slot) and `src/suite-slots/suite-slot-hold.ts` (the calling
 * process) both report their wait this way, and `suite-slots.ts` re-exports it.
 */
import { readFileSync } from "node:fs";

import { attemptAsync } from "../lib/attempt.ts";
import { IDLE_MS } from "./idle-holder.ts";
import { isSameRun } from "./run-of-process.ts";
import type { RunIdentity } from "./run-of-process.types.ts";
import { clearWaiting, holdersIn, recordWaiting, runUnitOfProcess } from "./suite-slot-record.ts";
import { lockFileOf } from "./suite-slot-record/slot-folder.ts";
import type { BoardConnect, HeldByInput, ReasonNow, ReportState, Said, SayingWhy, WaitingMessageInput, WaitReport, WaitReportOptions } from "./suite-slot-wait-report.types.ts";

const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;

/**
 * The report of a suite's wait to start, in the slot folder `slotDir` on the clock `now`, written with `write` at the first `say` and then once every `reportMs`. `record` writes `waiting-<pid>` in `slotDir`, with
 * `label`: who waits and since when, which the board reads to name the holder of a slot that a run has waited for too long (HEY-244), and which gives a run its turn when the board does not answer (HEY-552).
 */
export function waitReport({ slotDir, write, reportMs, now, label = "" }: WaitReportOptions): WaitReport {
  const state: ReportState = { began: now(), reportedAt: null, isRecorded: false };
  const options = { slotDir, write, reportMs, now, label };
  return {
    record: () => recordOnce(options, state),
    say: (reason) => sayWait(options, state, reason),
    isDue: () => isReportDue(options, state),
    waited: () => (state.reportedAt === null ? null : now() - state.began),
    taken: () => { if (state.isRecorded) clearWaiting(slotDir, process.pid); },
  };
}

/** Write the record of the wait that `options` describe, unless `state` says it is written. */
function recordOnce(options: WaitReportOptions, state: ReportState): void {
  const { slotDir, write, label = "" } = options;
  if (!state.isRecorded) recordWaiting({ dir: slotDir, pid: process.pid, began: state.began, label, write });
  Object.assign(state, { isRecorded: true });
}

/** Whether the next report of `state` is due, by the clock and report time of `options`. */
function isReportDue(options: WaitReportOptions, state: ReportState): boolean {
  const { reportedAt } = state;
  return reportedAt === null || options.now() - reportedAt >= options.reportMs;
}

/** Say that the run waits for `reason`, and record its wait first, when a report of `state` is due by `options`. */
function sayWait(options: WaitReportOptions, state: ReportState, reason: string): void {
  if (!isReportDue(options, state)) return;
  recordOnce(options, state);
  const { slotDir, write, now, label = "" } = options;
  write(waitingMessage({ slotDir, reason, waited: now() - state.began, now: now(), waiter: { label, unit: runUnitOfProcess(process.pid) } }));
  Object.assign(state, { reportedAt: now() });
}

/**
 * What says on `report` why a suite waits: at once what it is `told`, and then, until it is told to `stop`, what `reasonNow` reads, each time a report is due, looked for every `pollMs`. The board says why once, so
 * the words of each minute are read from its list of those who wait.
 */
export function sayingAgain(report: WaitReport, reasonNow: ReasonNow, pollMs: number): SayingWhy {
  const said: Said = { reason: null, isLooking: false };
  const tick = setInterval(() => void sayWhenDue(report, reasonNow, said), pollMs);
  const told = (reason: string): void => sayTold(report, said, reason);
  const stop = (): void => {
    Object.assign(said, { isStopped: true });
    clearInterval(tick);
  };
  return { told, stop };
}

/** Say on `report` the `reason` the board has told, and keep it in `said`. */
function sayTold(report: WaitReport, said: Said, reason: string): void {
  Object.assign(said, { reason });
  report.say(reason);
}

/** When a report of `report` is due, say what `reasonNow` reads, else what was `said` last; nothing before anything was said, or while another read runs. */
async function sayWhenDue(report: WaitReport, reasonNow: ReasonNow, said: Said): Promise<void> {
  if (said.reason === null || said.isLooking || !report.isDue()) return;
  Object.assign(said, { isLooking: true });
  const reason = (await reasonNow()) ?? said.reason;
  if (said.isStopped === true) return;
  report.say(reason);
  Object.assign(said, { reason, isLooking: false });
}

/** Why the ask of the lease of `pid` waits now, as the board that `connect` reaches lists it, or null when it cannot be read. */
export async function reasonOfWait(connect: BoardConnect, pid: number): Promise<string | null> {
  const read = await attemptAsync(async () => {
    using client = await connect();
    const { waiting = [] } = await client.budget(pid);
    return waiting.find((each) => each.pid === pid)?.reason ?? null;
  });
  return read.ok ? read.value : null;
}

/** What a waiting run prints: why it waits (`reason`), which suites of `slotDir` run now, and how long it has waited (`waited`), at the time `now`, to the run `waiter`. */
function waitingMessage({ slotDir, reason, waited, now, waiter }: WaitingMessageInput): string {
  const running = holdersIn(slotDir).map(({ slot }) => `  ${describeSlot(slotDir, slot, now)}${ownRunMark(slotDir, slot, waiter)}\n`);
  const idle = `A suite that does nothing for ${IDLE_MS / MS_PER_SECOND / SECONDS_PER_MINUTE} minutes is ended.`;
  const suites = running.length === 0 ? "no other suite is seen running" : `${running.length} suite${running.length === 1 ? " runs" : "s run"} now:`;
  return `suite-slots: this test suite waits to start (waited ${span(waited)}): ${reason}\n${idle} ${suites}\n${running.join("")}`;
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
