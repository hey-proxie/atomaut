/**
 * Programs started off the calling thread (HEY-490). Starting a child is done on the thread that asks, and while the drive is busy it held the board's thread for seconds. The board starts one worker thread that
 * starts them for it; a command and a test start their own, as before.
 *
 * @module
 */
import { Worker } from "node:worker_threads";
import type { ProgramAnswered, ProgramRequest, ProgramAnswer } from "./program-thread.types.ts";

let isOn = false;
let thread: Worker | null = null;
let asked = 0;
const waiting = new Map<number, ProgramAnswered>();

/** Start each later program of {@link askProgramThread}'s callers on a thread of its own. */
export function startProgramThread(): void {
  isOn = true;
}

/** Start programs on the calling thread again, and end the thread. For tests. */
export async function stopProgramThread(): Promise<void> {
  isOn = false;
  await thread?.terminate();
}

export const hasProgramThread = (): boolean => isOn;

/**
 * Run the program of `request` on the program thread, and answer what `execFile`'s callback was given there. A thread that ended answers every program it held with why.
 * @param request the program, its arguments, options and input
 * @param signal ends the program when it fires
 */
export function askProgramThread(request: Omit<ProgramRequest, "id">, signal?: AbortSignal): Promise<ProgramAnswer> {
  asked += 1;
  const id = asked;
  return new Promise((done) => {
    const abort = (): void => thread?.postMessage({ abort: id });
    waiting.set(id, (answer) => {
      signal?.removeEventListener("abort", abort);
      done(answer);
    });
    const running = threadNow();
    running.ref();
    running.postMessage({ ...request, id });
    if (signal?.aborted === true) abort();
    else signal?.addEventListener("abort", abort, { once: true });
  });
}

function threadNow(): Worker {
  if (thread !== null) return thread;
  const started = new Worker(new URL("./program-thread-worker.ts", import.meta.url));
  started.on("message", answered);
  started.on("error", (error: Error) => ended(started, error.message));
  started.on("exit", () => ended(started, "the thread that starts programs ended"));
  thread = started;
  return started;
}

function answered(answer: ProgramAnswer): void {
  const done = waiting.get(answer.id);
  waiting.delete(answer.id);
  if (waiting.size === 0) thread?.unref();
  done?.(answer);
}

function ended(which: Worker, why: string): void {
  if (thread !== which) return;
  thread = null;
  const held = [...waiting];
  waiting.clear();
  for (const [id, done] of held) done({ id, error: { message: why }, stdout: "", stderr: "" });
}
