/**
 * Programs started off the calling thread (HEY-490). Starting a child is done on the thread that asks, and while the drive is busy it held the board's thread for seconds. The board starts one worker thread that
 * starts them for it; a command and a test start their own, as before.
 *
 * @module
 */
import { join } from "node:path";
import { Worker } from "node:worker_threads";

import { countProgramStart } from "../../ticket-mode/board-use/program-count.ts";
import type { Abort, ProgramAnswer, ProgramAnswered, ProgramRequest, ProgramThread } from "./program-thread.types.ts";

const state: ProgramThread = { isOn: false, thread: null, asked: 0, waiting: new Map() };

/** Start each later program of {@link askProgramThread}'s callers on a thread of its own. */
export function startProgramThread(): void {
  state.isOn = true;
}

/** Start programs on the calling thread again, and end the thread. For tests. */
export async function stopProgramThread(): Promise<void> {
  state.isOn = false;
  await state.thread?.terminate();
}

export const hasProgramThread = (): boolean => state.isOn;

/**
 * Run the program of `request` on the program thread, and answer what `execFile`'s callback was given there. A thread that ended answers every program it held with why.
 * @param request the program, its arguments, options and input
 * @param signal ends the program when it fires
 */
export function askProgramThread(request: Omit<ProgramRequest, "id">, signal?: AbortSignal): Promise<ProgramAnswer> {
  countProgramStart(request.file, request.commandArguments);
  state.asked += 1;
  const id = state.asked;
  return new Promise((done) => ask({ ...request, id }, done, signal));
}

function ask(request: ProgramRequest, done: ProgramAnswered, signal: AbortSignal | undefined): void {
  const abort = (): void => state.thread?.postMessage({ abort: request.id });
  state.waiting.set(request.id, (answer) => {
    signal?.removeEventListener("abort", abort);
    done(answer);
  });
  send(request);
  if (signal !== undefined) abortOn(signal, abort);
}

function send(request: ProgramRequest): void {
  const running = threadNow();
  running.ref();
  running.postMessage(request);
}

function abortOn(signal: AbortSignal, abort: Abort): void {
  if (signal.aborted) abort();
  else signal.addEventListener("abort", abort, { once: true });
}

function threadNow(): Worker {
  if (state.thread !== null) return state.thread;
  const started = new Worker(join(import.meta.dirname, "program-thread-worker.ts"));
  started.on("message", answered);
  started.on("error", (error: Error) => ended(started, error.message));
  started.on("exit", () => ended(started, "the thread that starts programs ended"));
  state.thread = started;
  return started;
}

function answered(answer: ProgramAnswer): void {
  const done = state.waiting.get(answer.id);
  state.waiting.delete(answer.id);
  if (state.waiting.size === 0) state.thread?.unref();
  done?.(answer);
}

function ended(which: Worker, why: string): void {
  if (state.thread !== which) return;
  state.thread = null;
  const held = [...state.waiting];
  state.waiting.clear();
  for (const [id, done] of held) done({ id, error: { message: why }, stdout: "", stderr: "" });
}
