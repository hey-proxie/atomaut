/** The thread of {@link askProgramThread}: it runs each program it is sent under `execFile` and sends back what the callback was given (HEY-490). */
import { execFile } from "node:child_process";
import { parentPort } from "node:worker_threads";
import type { ProgramAbort, ProgramRequest } from "./program-thread.types.ts";

const running = new Map<number, AbortController>();

parentPort?.on("message", (message: ProgramRequest | ProgramAbort) => {
  if ("abort" in message) return running.get(message.abort)?.abort();
  run(message);
});

function run({ id, file, commandArguments, options, input }: ProgramRequest): void {
  const controller = new AbortController();
  running.set(id, controller);
  const child = execFile(file, [...commandArguments], { ...options, signal: controller.signal }, (error, stdout, stderr) => {
    running.delete(id);
    const failure = error as (Error & { code?: number | string; signal?: NodeJS.Signals | null; killed?: boolean }) | null;
    const told = failure === null ? null : { message: failure.message, code: failure.code, signal: failure.signal, killed: failure.killed };
    parentPort?.postMessage({ id, error: told, stdout, stderr });
  });
  if (input !== undefined) child.stdin?.end(input);
}
