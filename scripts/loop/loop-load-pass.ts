/**
 * Nothing loads this file but the throwaway environment `startThrowawayInstance` builds for a board whose passes are `asked` (HEY-539): the board makes a pass when the test calls `startPass()`, and no other,
 * and says when the programs it started have ended. A board that passes on a timer starts more programs the longer a slow host keeps it alive, and one stopped while its work goes on starts fewer.
 */
import { ChildProcess } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { BroadcastChannel, isMainThread } from "node:worker_threads";

import type { Look, Pass, PassFiles, PassState, Spawning, Tell } from "./loop-load-pass.types.ts";

/** How often the board is looked at, in ms. */
const POLL_MS = 50;
/** How many looks in a row must find no program running, and none started since the one before, for the board to have settled: the work between two programs of a chain is far shorter. Looks, not time, so a slow host waits longer. */
const SETTLED_LOOKS = 20;
/** The channel the instance's other threads tell its board thread on, of each program they start (1) and see end (-1): the board starts most of its programs on a thread of their own. A channel reaches one process only. */
const PROGRAMS = "loop-load-programs";
const { LOOP_LOAD_PASS_START: start, LOOP_LOAD_PASS_SETTLED: settled, ATOMAUT_TICK_MS: passMs } = process.env;

/** Whether this is the instance's board thread: the main thread of `ticket-mode/server-cli.ts`. The programs the instance starts inherit this preload through NODE_OPTIONS. */
const isBoardThread = (): boolean => isMainThread && (process.argv[1] ?? "").endsWith("ticket-mode/server-cli.ts");

if (start !== undefined && settled !== undefined && isBoardThread()) askedBoard({ start, settled });
else if (!isMainThread && settled !== undefined) tellBoard();

/** Makes this thread's board pass only when asked, and say when it has settled, through the test's `files`. */
function askedBoard(files: PassFiles): void {
  const state: PassState = { ...files, running: 0, started: 0, pass: undefined, isMade: false };
  countPrograms(state);
  keepPass(state);
}

/** Tells the board thread of each program this thread starts, and of its end. */
function tellBoard(): void {
  const board = new BroadcastChannel(PROGRAMS);
  board.unref();
  watchPrograms((change) => { board.postMessage(change); });
}

/** Keeps in `state` how many programs are running and how many were ever started, from what this thread and the others tell. */
function countPrograms(state: PassState): void {
  const tell = counterOf(state);
  const others = new BroadcastChannel(PROGRAMS);
  others.onmessage = (message) => tell((message as MessageEvent<1 | -1>).data);
  others.unref();
  watchPrograms(tell);
}

/** What counts each program started or ended into `state`. */
function counterOf(state: PassState): Tell {
  return (change) => {
    Object.assign(state, { running: state.running + change, started: state.started + (change > 0 ? 1 : 0) });
  };
}

/** Tells `tell` of each program this thread starts, and of its end. */
function watchPrograms(tell: Tell): void {
  const prototype = ChildProcess.prototype as unknown as Spawning;
  const { spawn } = prototype;
  prototype.spawn = function (this: ChildProcess, options) {
    tell(1);
    tellOfEnd(this, tell);
    return spawn.call(this, options);
  };
}

/** Tells `tell`, once, that `child` has ended: by its exit, or by the error of one that never started. */
function tellOfEnd(child: ChildProcess, tell: Tell): void {
  let isOver = false;
  const over = (): void => {
    if (!isOver) tell(-1);
    isOver = true;
  };
  child.once("exit", over).once("error", over);
}

/** Keeps in `state` the pass the board sets on its interval, the one timer whose period is the pass's, so that it is made only when asked, and looks at the board from now on. */
function keepPass(state: PassState): void {
  const interval = globalThis.setInterval;
  const standIn = (run: Pass, ms?: number): NodeJS.Timeout => {
    if (ms !== Number(passMs)) return interval(run, ms);
    Object.assign(state, { pass: run });
    return interval(() => {}, ms).unref();
  };
  Object.assign(globalThis, { setInterval: standIn });
  interval(lookAt(state), POLL_MS).unref();
}

/** One look at the board in `state`, each time it is called: makes the asked pass, once, and writes into the state's file at `settled` that the board has settled, before the pass or after it. */
function lookAt(state: PassState): Pass {
  const look: Look = { quiet: 0, seen: 0 };
  return () => {
    if (makeAskedPass(state)) look.quiet = 0;
    noteQuiet(state, look);
    if (look.quiet === SETTLED_LOOKS) writeFileSync(state.settled, state.isMade ? "passed" : "started");
  };
}

/** Makes the pass of the board in `state` when its file at `start` asks for one not yet made, and says whether it did. */
function makeAskedPass(state: PassState): boolean {
  const { pass } = state;
  if (pass === undefined || state.isMade || !existsSync(state.start)) return false;
  Object.assign(state, { isMade: true });
  pass();
  return true;
}

/** Counts in `look` one more quiet look when `state` has no program running and none started since the last one, and none otherwise. */
function noteQuiet(state: PassState, look: Look): void {
  const isQuiet = state.running === 0 && state.started === look.seen;
  Object.assign(look, { quiet: isQuiet ? look.quiet + 1 : 0, seen: state.started });
}
