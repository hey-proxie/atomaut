import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";
import type { ExecOptions, ExecResult } from "../../src/plugins/manifest.ts";

/** The most a program may print before the command stops reading it. */
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

type Child = ChildProcessByStdio<null, Readable, Readable>;

/**
 * Runs a program for real, without holding the event loop: its status (null when it could not start, ran past `timeoutMs` or printed more than {@link MAX_OUTPUT_BYTES}, with the reason in stderr) and what
 * it printed. A program that a signal ended answers a null status and what it printed. Never rejects.
 * A plugin imports core's types only (ADR 0001), so a command runs its own runner with this spawn, not core's deps.
 * A cut program is answered at once: its pipes are let go, so a grandchild still holding them cannot keep the answer waiting for `close`.
 * @param file the program to run, such as `gh`
 * @param args the arguments the program gets, one per entry
 * @param options the extra environment and the optional `timeoutMs`
 */
export function commandExecAsync(file: string, args: readonly string[], options: ExecOptions = {}): Promise<ExecResult> {
  return new Promise((done) => {
    const child = spawn(file, [...args], { env: { ...process.env, ...options.env }, stdio: ["ignore", "pipe", "pipe"] });
    const stop = (code: string) => {
      clearTimeout(timer);
      child.kill("SIGTERM");
      child.stdout.destroy();
      child.stderr.destroy();
      done({ status: null, stdout: "", stderr: `spawn ${file} ${code}` });
    };
    const timer = options.timeoutMs === undefined ? undefined : setTimeout(() => stop("ETIMEDOUT"), options.timeoutMs);
    const printed = collectOutput(child, () => stop("ENOBUFS"));
    child.once("error", (error) => {
      clearTimeout(timer);
      done({ status: null, stdout: "", stderr: error.message });
    });
    child.once("close", (status) => {
      clearTimeout(timer);
      done({ status, ...printed() });
    });
  });
}

/**
 * What `child` prints on stdout and stderr, kept until together it passes {@link MAX_OUTPUT_BYTES}; `overflowed` is called on a chunk that passes that, and the chunk is dropped.
 * @param child the running program whose output is read
 * @param overflowed called once the output passes the limit
 */
function collectOutput(child: Child, overflowed: () => void): () => { stdout: string; stderr: string } {
  let bytes = 0;
  const keep = (stream: Readable) => {
    const chunks: Buffer[] = [];
    stream.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > MAX_OUTPUT_BYTES) overflowed();
      else chunks.push(chunk);
    });
    return () => Buffer.concat(chunks).toString("utf8");
  };
  const stdout = keep(child.stdout);
  const stderr = keep(child.stderr);
  return () => ({ stdout: stdout(), stderr: stderr() });
}
