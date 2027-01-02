/**
 * Ask the real, pinned `hc` the questions atomaut depends on, in isolation: `node scripts/herdr-core/check.ts` (Linux).
 *
 * One line per case: `ok`, `differs` (from herdr, which is no failure) or `stops us`, with what was seen. It exits 1 on any
 * `stops us`. Everything it starts runs in one temporary folder of its own and is ended and removed before it exits.
 */
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";

import { Bench, starts } from "./bench.ts";
import { coreRestarted, events, holderGone } from "./core-cases.ts";
import { clientGone, exits } from "./end-cases.ts";
import type { Case, Outcome, Program, ServerStatus, Verdict } from "./index.types.ts";
import { keys, reading, typing } from "./input-cases.ts";
import { hostState, isolation, strayFolders } from "./isolation.ts";
import { HC_SHA256, HC_VERSION, hcTarget } from "./pin.ts";
import { type ScratchCore, scratchCore } from "./scratch.ts";
import { sameName, start } from "./start-cases.ts";

const TIME_LIMIT = 5 * 60_000;

const CASES: readonly Case[] = [
  [2, "start", start],
  [3, "the same name twice", sameName],
  [4, "read", reading],
  [5, "type", typing],
  [6, "keys and interrupt", keys],
  [7, "exit", exits],
  [8, "client gone", clientGone],
  [9, "core restarted", coreRestarted],
  [10, "holder gone", holderGone],
  [11, "events", events],
];

await main();

async function main(): Promise<void> {
  const before = hostState();
  process.stdout.write(`hc ${HC_VERSION}, sha256 ${HC_SHA256[hcTarget(process.platform, process.arch)]}\n`);
  const core = await scratchCore();
  const { stray, isStopped } = await onCore(core);
  const isIsolationStopped = print(1, "isolation", isolation(stray, before));
  if (isStopped || isIsolationStopped) process.exitCode = 1;
}

/** Run every case on `core` until the time limit or a signal; the core and what ran in it are gone afterwards, however it went. */
async function onCore(core: ScratchCore): Promise<Outcome> {
  const programs: Program[] = [];
  const limit = new AbortController();
  try {
    return await Promise.race([cases(core, programs), tooLong(limit.signal), interrupted(limit.signal)]);
  } finally {
    limit.abort();
    await destroy(core, programs);
  }
}

/** Fails after the time limit, unless `signal` says the cases are done first. */
async function tooLong(signal: AbortSignal): Promise<never> {
  await sleep(TIME_LIMIT, undefined, { signal });
  throw new Error("the check ran past its 5 minutes");
}

/** Fails on Ctrl-C, a terminate or an error nothing caught, so that the clean-up still runs; `signal` stops listening. */
async function interrupted(signal: AbortSignal): Promise<never> {
  const ends = ["SIGINT", "SIGTERM", "SIGHUP", "uncaughtException"].map((name) => once(process, name, { signal }));
  const [cause] = await Promise.race(ends);
  throw new Error(`the check was interrupted by ${cause}`);
}

/** Start `core` and ask every case of it; each fixture started is added to `programs`. */
async function cases(core: ScratchCore, programs: Program[]): Promise<Outcome> {
  await core.start();
  const bench = new Bench(core, await core.connect(), programs);
  const { pid } = await bench.connection.call<ServerStatus>("server.status");
  const stray = strayFolders(core, pid);
  const isStopped = await askedAll(bench);
  bench.connection.close();
  return { stray, isStopped };
}

async function askedAll(bench: Bench): Promise<boolean> {
  let isStopped = false;
  for (const one of CASES) isStopped = (await asked(bench, one)) || isStopped;
  return isStopped;
}

/** Ask `one` case of `bench` and print its line; gives whether it stops us. A program that started twice stops us whatever the case says. */
async function asked(bench: Bench, one: Case): Promise<boolean> {
  const [number, title, ask] = one;
  const answer = await answered(bench, ask);
  const repeated = bench.programs.filter((program) => starts(program) > 1).map((program) => program.address);
  if (repeated.length === 0) return print(number, title, answer);
  return print(number, title, { verdict: "stops us", seen: `${answer.seen}; run twice: ${repeated.join(", ")}` });
}

async function answered(bench: Bench, ask: Case[2]): Promise<Verdict> {
  try {
    return await ask(bench);
  } catch (error) {
    return { verdict: "stops us", seen: Error.isError(error) ? error.message : String(error) };
  }
}

function print(number: number, title: string, { verdict, seen }: Verdict): boolean {
  process.stdout.write(`${verdict.padEnd(8)} ${String(number).padStart(2)}. ${title}: ${seen}\n`);
  return verdict === "stops us";
}

/** End `core` and `programs`; a pid that would not end stops us. */
async function destroy(core: ScratchCore, programs: Program[]): Promise<void> {
  const left = await core.destroy(programs.map((program) => program.pid));
  if (left.length === 0) return;
  process.stdout.write(`stops us  clean-up: pids ${left.join(", ")} did not end\n`);
  process.exitCode = 1;
}
