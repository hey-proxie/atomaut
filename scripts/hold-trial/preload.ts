/**
 * Loaded into the trial's instance only (`hold-trial.ts`): once the arming file is there, each synchronous file and SQLite call of the board thread takes 5 ms more, as on a disk that is waited for,
 * and the time of each call site is summed over each turn of the loop. A call made inside another counts once. The board thread is the main thread of the program `ticket:serve` starts for the board.
 */
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import sqlite from "node:sqlite";
import { getCallSites } from "node:util";
import { isMainThread } from "node:worker_threads";
import type { Callable, Patchable, Report, Site, TurnCost, Recorder, Run } from "./hold-trial.types.ts";

const DELAY_MS = 5;
const TICK_MS = 50;
const REPORT_MS = 500;
const HOLD_MS = 1_000;
const STACK_FRAMES = 40;

const { HOLD_TRIAL_ARM: arm = "", HOLD_TRIAL_REPORT: report = "" } = process.env;
const { existsSync, writeFileSync, renameSync } = fs;
const sleeper = new Int32Array(new SharedArrayBuffer(4));
const holds: number[] = [];
const sites = new Map<string, Site>();
const now: Recorder = { turn: null, depth: 0, isArmed: false, last: performance.now() };

if (isMainThread && process.argv[1]?.endsWith("/ticket-mode/server-cli.ts") === true) install();

function install(): void {
  slowEach(fs as unknown as Patchable, Object.keys(fs).filter((name) => name.endsWith("Sync")));
  slowEach(sqlite.DatabaseSync.prototype as unknown as Patchable, ["exec", "prepare", "close"]);
  slowEach(sqlite.StatementSync.prototype as unknown as Patchable, ["run", "get", "all"]);
  syncBuiltinESMExports();
  watch();
}

function slowEach(target: Patchable, names: readonly string[]): void {
  const present = names.filter((name) => typeof target[name] === "function");
  Object.assign(target, Object.fromEntries(present.map((name) => [name, slowed(target[name] as Callable, name)])));
}

function slowed(call: Callable, name: string): Callable {
  const wrapper = function (this: unknown, ...given: unknown[]): unknown {
    const run: Run = () => Reflect.apply(call, this, given);
    return now.isArmed && now.depth === 0 ? timed(run, name) : run();
  };
  return Object.defineProperties(wrapper, Object.getOwnPropertyDescriptors(call)) as Callable;
}

const timed = (run: Run, name: string): unknown => noted(run, name, performance.now());

function noted(run: Run, name: string, started: number): unknown {
  try {
    return delayed(run);
  } finally {
    note(`${name} at ${callSite()}`, performance.now() - started);
  }
}

/** What `run` gives after the disk's delay, with the calls it makes itself left alone. */
function delayed(run: Run): unknown {
  const leave = entered();
  try {
    return run();
  } finally {
    leave();
  }
}

/** Waits as the disk would, and gives what ends the call. */
function entered(): Run {
  now.depth += 1;
  Atomics.wait(sleeper, 0, 0, DELAY_MS);
  return () => { now.depth -= 1; };
}

/** The nearest frame of the tree's source, as `path:line`. */
function callSite(): string {
  const own = getCallSites(STACK_FRAMES).find(({ scriptName }) => /\/(?:src|plugins)\//.test(scriptName) && !scriptName.includes("node_modules"));
  return own === undefined ? "(outside the source)" : `${own.scriptName.replace(/^.*?\/(?=(?:src|plugins)\/)/, "")}:${own.lineNumber}`;
}

function note(name: string, ms: number): void {
  const turn = now.turn ?? openTurn();
  const cost = turn.get(name) ?? { ms: 0, calls: 0 };
  turn.set(name, { ms: cost.ms + ms, calls: cost.calls + 1 });
}

function openTurn(): Map<string, TurnCost> {
  const turn = new Map<string, TurnCost>();
  now.turn = turn;
  setImmediate(closeTurn, turn);
  return turn;
}

/** Adds each call site of the `turn` that ended to its worst turn. */
function closeTurn(turn: ReadonlyMap<string, TurnCost>): void {
  for (const [name, cost] of turn) addToSite(name, cost);
  now.turn = null;
}

function addToSite(name: string, cost: Readonly<TurnCost>): void {
  const site = sites.get(name) ?? { worstMs: 0, worstCalls: 0, totalMs: 0, calls: 0 };
  const worst = cost.ms > site.worstMs ? { worstMs: cost.ms, worstCalls: cost.calls } : {};
  sites.set(name, { ...site, ...worst, totalMs: site.totalMs + cost.ms, calls: site.calls + cost.calls });
}

function watch(): void {
  setInterval(look, TICK_MS).unref();
  setInterval(write, REPORT_MS).unref();
}

/** A tick that comes late was held for that long. */
function look(): void {
  const at = performance.now();
  if (now.isArmed) holds.push(Math.max(0, at - now.last - TICK_MS));
  now.isArmed ||= existsSync(arm);
  now.last = at;
}

function write(): void {
  const body: Report = { longestMs: Math.round(Math.max(0, ...holds)), holdsOverSecond: holds.filter((ms) => ms > HOLD_MS).length, sites: Object.fromEntries(sites) };
  writeFileSync(`${report}.next`, JSON.stringify(body));
  renameSync(`${report}.next`, report);
}
