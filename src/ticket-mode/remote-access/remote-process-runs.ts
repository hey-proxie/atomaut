/**
 * The child processes `remote.ts` runs: a run that is waited for to its end, and a tunnel that is started detached and stopped later. Each keeps the tail of its stderr.
 */
import { spawn } from "node:child_process";

/** How a process ended: its exit code, null when a signal ended it, and the end of what it wrote to stderr. */
export type Exit = Readonly<{ code: number | null; stderr: string }>;
const INFO_BYTES = 64 * 1024;

const STDERR_TAIL_CHARS = 4096;

export function runToEnd(argv: readonly string[], timeoutMs: number): Promise<Exit & Readonly<{ stdout: string }>> {
  return new Promise((done) => watchRun(launch(argv), timeoutMs, done));
}

function launch(argv: readonly string[]) {
  return spawn(argv[0], argv.slice(1), { stdio: ["ignore", "pipe", "pipe"] });
}

type Child = ReturnType<typeof launch>;

function watchRun(child: Child, timeoutMs: number, done: (exit: Exit & Readonly<{ stdout: string }>) => void): void {
  const output = captureOutput(child);
  const timer = setTimeout(() => {
    child.kill("SIGKILL");
    done({ code: null, stdout: "", stderr: output.stderr() });
  }, timeoutMs);
  child.on("error", (err) => finishRun(timer, done, { code: 127, stdout: "", stderr: err.message }));
  child.on("close", (code) => finishRun(timer, done, { code, stdout: output.stdout(), stderr: output.stderr() }));
}

function finishRun(timer: ReturnType<typeof setTimeout>, done: (exit: Exit & Readonly<{ stdout: string }>) => void, exit: Exit & Readonly<{ stdout: string }>): void {
  clearTimeout(timer);
  done(exit);
}

function captureOutput(child: Child): { stdout: () => string; stderr: () => string } {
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

export function startDetached(argv: readonly string[]): Readonly<{ exited: Promise<Exit>; stop(): void }> {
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
    child.on("error", (err) => done({ code: 127, stderr: err.message }));
    child.on("close", (code) => done({ code, stderr }));
  });
}
