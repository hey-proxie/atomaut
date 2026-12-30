/**
 * Runs `herdr` for the org, synchronously or over the async runner, and turns a refusal into the error the callers read.
 * A probe of an ended seat is quiet (stderr of {@link GONE_CODES} is not echoed), and every other refusal is written out.
 */
import { execFileSync } from "node:child_process";

import { levelLine } from "../lib/text/level-line.ts";
import type { ExecResult } from "../plugins/manifest/dependencies.types.ts";
import { realExecAsync } from "../plugins/programs/real-seams.ts";
import type { ProgramExit } from "../ticket-mode/outside-calls/outside-client.types.ts";
import { countProgram } from "../ticket-mode/outside-calls/outside-client/count-program.ts";
import type { FailedProbe, HerdrAnswerOptions, ProgramFailureFields } from "./herdr-runner.types.ts";
import { isWaitingRefusal } from "./prompt-refusals.ts";

/** The answers an ENDED seat gives a probe: the seat or its pane is gone, which every caller reads as `unknown` / `false` / gone. */
const GONE_CODES = ["agent_not_found", "pane_not_found"];

/** herdr's refusal to read the screen of an agent that is working. */
const BUSY_CODE = "agent_not_idle";

export const defaultRun = (commandArguments: string[]) => herdrRun(commandArguments);

/**
 * Runs one `herdr` probe. The child's stderr is captured, not inherited: a probe of an ended seat is refused with {@link GONE_CODES} once per
 * probe per tick, and that expected answer must not reach the tick's journal. The captured stderr rides on the thrown error
 * (`err.stderr`) for the callers that read it; any other refusal is still written to this process's stderr, so it stays in the journal.
 * A herdr cut at its bound or that could not start has no status, so its reason is its code (`ETIMEDOUT`, `ENOENT`).
 *
 * @param commandArguments the arguments to herdr
 * @param timeout how long the probe may run, in milliseconds; 30 seconds by default
 */
export function herdrRun(commandArguments: string[], timeout: number = 30_000): string {
  try {
    return herdrSucceeded(execFileSync("herdr", commandArguments, { encoding: "utf8", timeout, stdio: ["ignore", "pipe", "pipe"] }));
  } catch (error) {
    throw herdrFailed(error);
  }
}

/**
 * Counts a probe that answered and passes its stdout on.
 *
 * @param stdout what herdr answered
 */
function herdrSucceeded(stdout: string): string {
  countProgram("herdr", { status: 0, stderr: "" });
  return stdout;
}

/**
 * Counts a probe that failed, writes its stderr unless it is an expected gone answer, and returns the error to throw, carrying the exit.
 *
 * @param error the thrown failure
 */
function herdrFailed(error: unknown): unknown {
  const failed = (error ?? {}) as FailedProbe;
  const stderr = String(failed.stderr ?? "");
  const exit: ProgramExit = { status: typeof failed.status === "number" ? failed.status : null, stderr: stderr || String(failed.code ?? "") };
  countProgram("herdr", exit);
  if (stderr && GONE_CODES.every((code) => !stderr.includes(code))) process.stderr.write(stderr);
  return typeof error === "object" && error !== null ? Object.assign(error, { exit }) : error;
}

/**
 * The default of the async reads, the way {@link defaultRun} is the default of the synchronous ones.
 *
 * @param commandArguments the arguments to herdr
 */
export const defaultRunAsync = (commandArguments: string[]) => herdrRunAsync(commandArguments);

/**
 * {@link herdrRun} without holding the loop: the same program, bound and stderr rule, run through `realExecAsync` so the event loop goes on while herdr answers. It resolves stdout.
 * A non-zero exit, a timeout or a herdr that cannot start rejects with {@link herdrAnswer}'s error. It is made once and counted by `realExecAsync`, outside the board's client,
 * since the pool's own herdr calls go through that client (`ticket-mode/pool/pool-herdr.ts`). An aborted `signal` stops the program, and the call rejects.
 *
 * @param commandArguments the arguments to herdr
 * @param timeout how long the probe may run, in milliseconds; 30 seconds by default
 * @param signal stops the program when aborted
 */
export async function herdrRunAsync(commandArguments: string[], timeout: number = 30_000, signal?: AbortSignal): Promise<string> {
  return herdrAnswer(commandArguments, await realExecAsync("herdr", commandArguments, { timeoutMs: timeout, signal }));
}

/**
 * {@link herdrRunAsync} for a caller that says itself why the call failed: a refusal's stderr rides on the error (`err.stderr`) and is not written out, so a call made again and
 * again does not log the same refusal each time.
 *
 * @param commandArguments the arguments to herdr
 * @param timeout how long the call may run, in milliseconds
 * @param signal stops the program when aborted
 */
export async function herdrRunQuietlyAsync(commandArguments: string[], timeout: number, signal?: AbortSignal): Promise<string> {
  return herdrAnswer(commandArguments, await realExecAsync("herdr", commandArguments, { timeoutMs: timeout, signal }), { echo: false });
}

/**
 * herdr's stdout when `answer` succeeded; else it throws {@link programFailure}'s error carrying the `exit` the one rule classes it by (`failureKindOf`: a herdr cut at its bound is transient, a refusal
 * is herdr answering), and, when `echo` is on, writes a refusal's stderr to this process's stderr unless it holds a {@link GONE_CODES} code. A read refused because the agent is busy is written as one line that states it is info. `agent start`'s busy-pane retry turns the echo off: each refusal
 * it waits through is expected. A prompt its sender sends again (`resent`) that herdr refuses while it waits for the agent is written by the sender alone (HEY-426).
 *
 * @param commandArguments the arguments the program was run with
 * @param answer what the program answered
 * @param options whether a refusal's stderr is written out
 * @param options.echo write a refusal's stderr to this process's stderr
 * @param options.resent the sender sends a refused prompt again
 */
export function herdrAnswer(commandArguments: readonly string[], answer: ExecResult, { echo = true, resent = false }: HerdrAnswerOptions = {}): string {
  if (answer.status === 0) return answer.stdout;
  const failure = Object.assign(programFailure("herdr", commandArguments, answer), { exit: { status: answer.status, stderr: answer.stderr } satisfies ProgramExit });
  const stderr = failure.stderr ?? "";
  const isSaidBySender = resent && isWaitingRefusal(stderr);
  if (echo && !isSaidBySender && isUnexpected(stderr)) process.stderr.write(refusalWords(commandArguments, stderr));
  throw failure;
}

/** Whether `stderr` says something, and not merely that the seat or its pane is gone. PURE. */
const isUnexpected = (stderr: string): boolean => stderr !== "" && GONE_CODES.every((code) => !stderr.includes(code));

/**
 * The `stderr` of a refused call as it is written out: a busy agent's refused read states that it is info. PURE.
 * @param arguments_ the arguments the call was made with
 * @param stderr the refusal herdr wrote
 */
const refusalWords = (arguments_: readonly string[], stderr: string): string => (isBusyRead(arguments_, stderr) ? `${levelLine(stderr.trimEnd(), "info")}\n` : stderr);

/**
 * Whether the refusal in `stderr` is herdr declining, because its agent is busy, the read of a pane that `arguments_` asked for. The caller is given the refusal and nothing was lost, unlike the same answer to a prompt or to keys. PURE.
 * @param arguments_ the arguments the call was made with
 * @param stderr the refusal herdr wrote
 */
const isBusyRead = (arguments_: readonly string[], stderr: string): boolean => stderr.includes(BUSY_CODE) && arguments_.some((argument, at) => (argument === "agent" || argument === "pane") && arguments_[at + 1] === "read");

/**
 * The error a program that did not succeed is rejected with, in the shape `execFileSync` throws it. A non-zero exit, or an end by a signal, is `Command failed: <argv>` and then the child's stderr, with `status`, `stdout`
 * and `stderr` on the error. A program that could not start, or was cut at its bound, has the reason ALONE as its message (`spawn herdr ETIMEDOUT`) and no `stderr` property, as the synchronous form's error has none:
 * the callers that quote a reason (`herdrReason`, `firstLine`, the door's `err.stderr ?? err.message`) then quote the reason and not the argv. PURE.
 *
 * @param file the program that was run
 * @param commandArguments the arguments it was run with
 * @param answer what the program answered
 */
export function programFailure(file: string, commandArguments: readonly string[], answer: ExecResult): Error & ProgramFailureFields {
  if (answer.spawnError !== undefined) return Object.assign(new Error(answer.spawnError), { status: answer.status, stdout: answer.stdout });
  return Object.assign(new Error(`Command failed: ${file} ${commandArguments.join(" ")}\n${answer.stderr}`), { status: answer.status, stdout: answer.stdout, stderr: answer.stderr });
}
