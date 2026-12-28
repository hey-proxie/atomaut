/**
 * The child processes `remote.ts` runs: a run that is waited for to its end, and a tunnel that is started detached and stopped later. Each keeps the tail of its stderr.
 */
import { spawn } from "node:child_process";

import type { CapturedOutput, DetachedRun, Exit, RunDone, RunResult } from "./remote-process-runs.types.ts";

const INFO_BYTES = 64 * 1024;

const STDERR_TAIL_CHARS = 4096;

export function runToEnd(argv: readonly string[], timeoutMs: number): Promise<RunResult> {
  return new Promise((done) => watchRun(launch(argv), timeoutMs, done));
}

function launch(argv: readonly string[]) {
  return spawn(argv[0], argv.slice(1), { stdio: ["ignore", "pipe", "pipe"] });
}

type Child = ReturnType<typeof launch>;

function watchRun(child: Child, timeoutMs: number, done: RunDone): void {
  const output = captureOutput(child);
  const timer = setTimeout(() => {
    child.kill("SIGKILL");
    done({ code: null, stdout: "", stderr: output.stderr() });
  }, timeoutMs);
  child.on("error", (error) => finishRun(timer, done, { code: 127, stdout: "", stderr: error.message }));
  child.on("close", (code) => finishRun(timer, done, { code, stdout: output.stdout(), stderr: output.stderr() }));
}

function finishRun(timer: ReturnType<typeof setTimeout>, done: RunDone, exit: RunResult): void {
  clearTimeout(timer);
  done(exit);
}

function captureOutput(child: Child): CapturedOutput {
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk: Buffer) => {
    if (stdout.length < INFO_BYTES) stdout += chunk.toString("utf8");
  });
  child.stderr.on("data", (chunk: Buffer) => {
    stderr = (stderr + chunk.toString("utf8")).slice(-STDERR_TAIL_CHARS);
  });
  return { stdout: () => stdout, stderr: () => stderr };
}

export function startDetached(argv: readonly string[]): DetachedRun {
  const child = launch(argv);
  child.stdout.resume();
  return {
    exited: exitOf(child),
    stop: () => {
      child.kill("SIGTERM");
    },
  };
}

function exitOf(child: Child): Promise<Exit> {
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => {
    stderr = (stderr + chunk.toString("utf8")).slice(-STDERR_TAIL_CHARS);
  });
  return new Promise<Exit>((done) => {
    child.on("error", (error) => done({ code: 127, stderr: error.message }));
    child.on("close", (code) => done({ code, stderr }));
  });
}
