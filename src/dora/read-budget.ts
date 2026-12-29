/**
 * The time limits every DORA read runs under: each child process, the list reads through the code host, and the budget of one repository.
 */
import { execFileSync } from "node:child_process";

import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { rows } from "../plugins/rows.ts";
import { isShaped } from "../trace/shaped.ts";
import type { AttemptRead, ReadLimits, ReadLimitsInput, ReadOf, Thrown, TimedStart } from "./read-budget.types.ts";

/** An npm registry document for a long-lived package is large. */
export const MAX_BUFFER = 256 * 1024 * 1024;
export const READ_TIMEOUT_SECONDS = 60;
/**
 * The longest ONE child (`gh`, `curl`) may run. Measured 2026-10-06: the merged-PR list of the biggest repository takes 28 s and the other calls 2 to 5 s, so 90 s is
 * three times the slowest read that succeeds, and a hung child ends here and says which call it was rather than holding the tick until `TimeoutStartSec`.
 */
export const READ_TIMEOUT_MS = 90 * 1000;
/**
 * The longest ONE repository's read may take in total, every child counted. A repository of 52 releases is 52 `commits/<tag>` lookups and a `compare` each at 2 to 5 s,
 * so about 3 minutes when healthy; this is that plus a margin, and past it the remaining children are not started and the repository is `unknown` with the call that ran out.
 */
export const REPOSITORY_BUDGET_MS = 240 * 1000;

/**
 * `git` with every inherited `GIT_*` variable scrubbed, so a leaked `GIT_DIR` cannot redirect a read of the clone onto another repository.
 * @param clone the clone to run git in
 * @param arguments_ the git arguments
 */
export const runGit = (clone: string, arguments_: string[]): string => run("git", ["-C", clone, ...arguments_], sandboxGitEnvironment());

/**
 * THE LIMITS THE CHILDREN RUN UNDER, for the repository being read. Module state because the readers are plain functions that call `run`, and the read is
 * synchronous, so one repository is read at a time (`readRepository` sets it and puts it back). `timedOut` says, in words, which call a limit ended AND WHICH LIMIT it was
 * (it ran its own, it ran what was left of the repository's budget, or it was never started because none was left), for the repository's reason.
 * @type {{ timeoutMs: number, deadlineAt: number, timedOut: string[] }}
 */
const readLimits: ReadLimits = { timeoutMs: READ_TIMEOUT_MS, deadlineAt: Infinity, timedOut: [] };

/**
 * @param command the program the call runs
 * @param arguments_ the arguments the call is made with
 * @returns the call as a person would name it: the command and the first two words that are not flags
 */
const callName = (command: string, arguments_: string[]): string => [command, ...arguments_.filter((argument) => !argument.startsWith("-")).slice(0, 2)].join(" ");

/** @param ms @returns {string} `90 s`, or `400 ms` below a second */
const durationOf = (ms: number): string => (ms < 1000 ? `${Math.round(ms)} ms` : `${Math.round(ms / 1000)} s`);

/**
 * @param command the program to run
 * @param arguments_ the arguments it is run with
 * @param environment the environment to run it in, the inherited one when none is given
 * @returns what it wrote to stdout
 */
export function run(command: string, arguments_: string[], environment?: Record<string, string | undefined>): string {
  return bounded(command, arguments_, (timeout) => execFileSync(command, arguments_, { encoding: "utf8", maxBuffer: MAX_BUFFER, stdio: ["ignore", "pipe", "ignore"], timeout, ...(environment !== undefined && { env: environment }) }));
}

/**
 * One read under this repository's budget and a call's own limit: `start` starts it, cut at the milliseconds it is given, and a call that ran past them is recorded as the one the budget (or its own limit) ended.
 * @param command the program the read runs
 * @param arguments_ the arguments it is run with
 * @param start starts the read, given the milliseconds it may run
 * @returns the answer of the call
 */
function bounded(command: string, arguments_: string[], start: TimedStart): string {
  const call = callName(command, arguments_);
  const timeout = Math.min(readLimits.timeoutMs, startable(call));
  try {
    return start(timeout);
  } catch (error) {
    if (!isShaped<Thrown>(error) || error.code !== "ETIMEDOUT") throw error;
    throw timedOutRead(call, timeout, error);
  }
}

function timedOutRead(call: string, timeout: number, error: unknown): Error {
  const timedOut = `${call} timed out after ${durationOf(timeout)}${timeout < readLimits.timeoutMs ? `, all that was left of this repository's read budget (a call's own limit is ${durationOf(readLimits.timeoutMs)})` : ""}`;
  readLimits.timedOut.push(timedOut);
  return new Error(timedOut, { cause: error });
}

/**
 * The milliseconds left of this repository's budget, or a throw that records `call` as the one the budget ended. Every read starts here, so a reader that
 * does not go through `run` (the ones a test injects) is bound by the same deadline.
 * @param call @returns {number}
 */
export function startable(call: string): number {
  const left = readLimits.deadlineAt - Date.now();
  if (left <= 0) refuseSpentBudget(call);
  return left;
}

function refuseSpentBudget(call: string): never {
  const refusal = `${call} was not started: this repository's read budget is spent`;
  readLimits.timedOut.push(refusal);
  throw new Error(refusal);
}

/**
 * The ONE place this file reaches the code host's program for a list read: the text of the answer, under the same budget and limit as every read. The connection readers and the operations of the code host's `rows` take it as their `run`.
 * @param arguments_ the arguments of the list read
 */
export const ghText = (arguments_: string[]): string => bounded(rows().command, arguments_, (timeoutMs) => rows().runnerWith({ maxBuffer: MAX_BUFFER, timeoutMs, echo: false })(arguments_));

/**
 * A read that throws is a refused one.
 * @template T
 * @param read the read to attempt
 * @returns the read's answer, or `null` when it was refused
 */
export function attempt<T>(read: AttemptRead<T>): T | null {
  try {
    return read();
  } catch {
    return null;
  }
}

export function withReadLimits<T>(limits: ReadLimitsInput, read: ReadOf<T>): T {
  const outer = installReadLimits({ ...limits, timedOut: [] });
  try {
    return read();
  } finally {
    installReadLimits(outer);
  }
}

/** Puts `next` in place of the limits in force and answers a copy of the ones it replaced. */
function installReadLimits(next: ReadLimits): ReadLimits {
  const outer = { ...readLimits };
  Object.assign(readLimits, next);
  return outer;
}

export function timedOutCalls(): string[] {
  return readLimits.timedOut;
}
