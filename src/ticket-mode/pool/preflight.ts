// @ts-check
/**
 * This module knows no tool: the command is the host's, run by `sh -c`, and the first line it prints is the reason shown.
 */
import { execFile } from "node:child_process";

import { stripAnsi } from "../../lib/text/strip-ansi.ts";
import type { Clock } from "./index.types.ts";
import type { ChildFailure, Held, Preflight, PreflightExec, PreflightFailure, PreflightOutcome, PreflightResult, PreflightRun, SettledPass } from "./preflight.types.ts";

/** The longest a command may be given, and the default. */
export const MAX_TIMEOUT_SECONDS = 600;
export const DEFAULT_TIMEOUT_SECONDS = 120;
/** How long a pass stands before the command is asked again, and how long a failure waits before the next try. */
export const PASS_FRESH_MS = 60_000;
export const FAIL_RETRY_MS = 60_000;
/** The longest reason the board shows. */
export const REASON_CHARS = 300;

/** What a command's own words are cleaned of before the board shows them: terminal colour codes. */

/**
 * The gate the pool asks before it starts a run. A pass stands for {@link PASS_FRESH_MS}, and a failure is tried again only after {@link FAIL_RETRY_MS}, so
 * a slow command is not run at every tick. Two asks at once share one run. With no commands it always passes and runs nothing.
 * A command that fails holds every run in the queue, so a worker is never started into a failure it cannot fix.
 * @param list the commands the host asks to pass, in order
 * @param exec the executor that runs one command
 * @param now the clock
 */
export function createGate(list: readonly Preflight[], exec: PreflightExec, now: Clock = Date.now) {
  return new Gate(list, exec, now);
}

/** The gate: what it remembers between asks is the last pass or failure, the ask under way, and since when it has failed. */
class Gate {
  private readonly list: readonly Preflight[];
  private readonly exec: PreflightExec;
  private readonly now: Clock;
  private settled: SettledPass | null = null;
  private asking: Promise<PreflightResult> | null = null;
  private since: number | null = null;

  constructor(list: readonly Preflight[], exec: PreflightExec, now: Clock) {
    this.list = list;
    this.exec = exec;
    this.now = now;
  }

  async check(): Promise<PreflightResult> {
    if (this.list.length === 0) return { ok: true };
    if (this.settled !== null && this.now() - this.settled.at < (this.settled.result.ok ? PASS_FRESH_MS : FAIL_RETRY_MS)) return this.settled.result;
    this.asking ??= this.settle();
    return this.asking;
  }

  /** Runs the commands once, keeps what they came to, and forgets the ask under way when it is done. */
  private async settle(): Promise<PreflightResult> {
    try {
      return this.remember(await runPreflights(this.list, this.exec));
    } finally {
      this.asking = null;
    }
  }

  /**
   * Keeps what a pass of the commands came to, and says so.
   * @param result what the pass came to
   */
  private remember(result: PreflightResult): PreflightResult {
    this.settled = { at: this.now(), result };
    this.since = result.ok ? null : (this.since ?? this.now());
    return result;
  }

  held(): Held | null {
    return this.settled === null || this.settled.result.ok || this.since === null ? null : { name: this.settled.result.name, reason: this.settled.result.reason, since: this.since };
  }
}

/**
 * Run each command in order and stop at the first that does not exit 0. A command that cannot be started counts as failed, with its error as the reason.
 * @param list the commands, in order
 * @param exec the executor that runs one command
 */
export async function runPreflights(list: readonly Preflight[], exec: PreflightExec): Promise<PreflightResult> {
  for (const command of list) {
    const failure = await failedCommand(command, exec);
    if (failure !== null) return failure;
  }
  return { ok: true };
}

async function failedCommand({ name, run, timeoutSeconds }: Preflight, exec: PreflightExec): Promise<PreflightFailure | null> {
  const outcome = await executeOrCatch(run, timeoutSeconds * 1000, exec);
  if ("error" in outcome) return { ok: false, name, reason: String((outcome.error as Error)?.message ?? outcome.error).split("\n", 1)[0].slice(0, REASON_CHARS) };
  if (outcome.ran.status !== 0 || outcome.ran.timedOut) return { ok: false, name, reason: reasonOf(outcome.ran, timeoutSeconds) };
  return null;
}

async function executeOrCatch(command: string, timeoutMs: number, exec: PreflightExec): Promise<PreflightOutcome> {
  try {
    return { ran: await exec(command, timeoutMs) };
  } catch (error) {
    return { error };
  }
}

/**
 * The words that say why a run did not pass: what the command printed, or how it ended. PURE.
 * @param run what the command did
 * @param timeoutSeconds the time it was given
 */
export function reasonOf(run: PreflightRun, timeoutSeconds: number): string {
  if (run.timedOut) return firstLine(run.output) ?? `did not finish within ${timeoutSeconds} s`;
  return firstLine(run.output) ?? (run.status === null ? "was stopped before it finished" : `exited ${run.status} and printed nothing`);
}

/**
 * The first line a command printed, with no colour and at most {@link REASON_CHARS} characters, or null when it printed nothing. A command must never print a secret, since this line is shown on the board.
 * @param output what the command printed
 */
export function firstLine(output: string): string | null {
  const line = stripAnsi(output).split("\n").map((row) => row.trim()).find((trimmed) => trimmed !== "");
  return line === undefined ? null : line.slice(0, REASON_CHARS);
}

/**
 * The real executor: `sh -c` in the instance's own environment, with its output captured and no input. Resolves, whatever the exit status.
 * @param command the shell command to run
 * @param timeoutMs how long it may run, in milliseconds
 */
export const shellPreflight: PreflightExec = (command, timeoutMs) => new Promise((done, fail) => {
  const child = execFile("sh", ["-c", command], { timeout: timeoutMs, encoding: "utf8", maxBuffer: 1_000_000 }, (error, stdout, stderr) => {
    const output = `${stdout}${stderr}`;
    if (error === null) return done({ status: 0, timedOut: false, output });
    const failure = error as ChildFailure;
    if (typeof failure.code === "string" && failure.code !== "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return fail(failure);
    done({ status: typeof failure.code === "number" ? failure.code : null, timedOut: failure.killed === true && failure.signal === "SIGTERM", output });
  });
  child.stdin?.end();
});
