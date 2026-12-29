/**
 * The pool's resume tests share this fixture: one live run over fakes, the restart reads a test moves, and the transcripts and workspaces the runs are seen in.
 */
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { present } from "../../lib/present.ts";
import { herdrName } from "../pool/pool.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import type { PoolDependencies } from "../pool/pool-seams.types.ts";
import { poolWorkSettled } from "../pool-settle/pool-settled-fixture.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import type { Clock, Fixture, HerdrSetup, MoveClock, Pool, Refusing, StartLiveGiven } from "./pool-resume-fixture.types.ts";
import type { RestartReads } from "./restart-reading.types.ts";
import { RESUME_PROMPT } from "./resume-prompt.ts";

export const MIN = 60_000;

export const T0 = Date.UTC(2026, 9, 25, 15, 0, 0);

export const INTERRUPTED = "⎿  Interrupted · What should Claude do instead?\n\n> ";

/**
 * The calls that opened a workspace, with the `--env` pairs each carried, in order.
 * @param calls the herdr calls made, each as its arguments
 */
export const createdWith = (calls: readonly string[][]) => calls.filter((arguments_) => arguments_.includes("workspace") && arguments_.includes("create"))
  .map((arguments_) => Object.fromEntries(arguments_.flatMap((argument, at) => (arguments_[at - 1] === "--env" ? [[argument.slice(0, argument.indexOf("=")), argument.slice(argument.indexOf("=") + 1)]] : []))));

/** Write `lines` as the transcript of the run `key`, where the pool of the fixture at `root` looks for its session. */
export function writeTranscript(root: string, key: string, lines: readonly string[]): void {
  const directory = join(root, "transcripts", "-ticket-folder");
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, `session-${herdrName(key)}.jsonl`), `${lines.join("\n")}\n`);
}

/**
 * herdr's service restarts and restores the pane without its environment, with the agent idle at its prompt, and one pass runs.
 * @param run the live run whose herdr restores its pane
 */
export async function restartIdle(run: Awaited<ReturnType<typeof liveRuns>>): Promise<void> {
  run.restartHerdrAt("2");
  run.herdr.restoreWithoutEnvironment();
  run.status.set(herdrName("NBF-1"), "idle");
  await run.advance(30_000);
}

/** Have `run` stop NBF-1 while the idle watch reads its pane. */
export function stopOnIdleWatchRead(run: Awaited<ReturnType<typeof liveRuns>>): void {
  const { herdr, pool } = run;
  const answer = herdr.run;
  herdr.run = (arguments_: string[]) => {
    const isIdleWatchRead = arguments_[3] === "read" && !arguments_.includes("--lines");
    if (isIdleWatchRead) void pool.stop("NBF-1");
    return answer(arguments_);
  };
}

/**
 * `keys` started and seen working, each with a `working` note written at T0, on a clock a test moves, by one pool over `deps`.
 * @param keys the keys of the runs to start
 * @param dependencies what the pool is built with, over the fixture's fakes
 * @param beforeStart is given the fixture's herdr before the first pass, to set its screens or sessions
 * @returns the fixture's parts, with `panes`: the pane each run had once started, by key. herdr numbers the panes in the order the starts reach it, so no test may assume one.
 */
export async function liveRuns(keys: readonly string[] = ["NBF-1", "NBF-2"], dependencies: Partial<PoolDependencies> = {}, beforeStart: HerdrSetup = () => {}) {
  const run = await startLive({ keys, deps: dependencies, beforeStart });
  const write = outcomeWriter(run.made.settings, run.now);
  await seeWorking({ run, keys, write });
  const panes = startedPanes(run.made, keys);
  return { ...run.made, pool: run.pool, reads: run.reads, held: run.held, refusing: run.refusing, write, panes, ...paneReadersOf(run.made), advance: run.advance, restartHerdrAt: run.restartHerdrAt, now: run.now };
}

function startedPanes(made: Fixture, keys: readonly string[]): Readonly<Record<string, string>> {
  return Object.fromEntries(keys.map((key) => [key, present(made.entry(key).pane, `the pane ${key} was started in`)]));
}

async function startLive({ keys, deps: dependencies, beforeStart }: StartLiveGiven) {
  const clock = movableClock();
  const { held, reads, setHerdr } = movableReads();
  const made = poolFixture({ keys, max: Math.max(3, keys.length), now: clock.now, restartReads: reads });
  const { herdr, refusing } = refusingHerdr(made);
  const pool = made.restart({ restartReads: reads, herdr, ...dependencies });
  beforeStart(made.herdr);
  await pool.tick();
  return { made, pool, reads, held, refusing, advance: advancerOf(pool, clock.move), restartHerdrAt: setHerdr, now: clock.now };
}

function refusingHerdr(made: Fixture) {
  const refusing: Refusing = { reason: null, tried: 0 };
  const herdr = (arguments_: string[]): string => {
    if (refusing.reason !== null && arguments_[3] === "prompt") refusing.tried += 1;
    if (refusing.reason !== null && arguments_[3] === "prompt") throw Object.assign(new Error("herdr exited 1"), { stderr: `${refusing.reason}\n` });
    return made.herdr.run(arguments_);
  };
  return { herdr, refusing };
}

async function seeWorking({ run, keys, write }: { run: Awaited<ReturnType<typeof startLive>>; keys: readonly string[]; write: ReturnType<typeof outcomeWriter> }): Promise<void> {
  for (const key of keys) run.made.status.set(herdrName(key), "working");
  await run.pool.tick();
  for (const key of keys) write(key, { kind: "working", reason: `${key}: step 2 of 7`, currentStep: 2 });
  await run.pool.tick();
}

function outcomeWriter(settings: Fixture["settings"], now: Clock) {
  return (key: string, outcome: Record<string, unknown>): void => {
    const file = join(ticketDirectory(settings, key), "outcome.json");
    writeFileSync(file, JSON.stringify(outcome));
    utimesSync(file, new Date(now()), new Date(now()));
  };
}

function paneReadersOf(made: Fixture) {
  const agentCalls = () => made.herdr.calls.filter((arguments_) => arguments_[2] === "agent" && ["prompt", "read", "send-keys", "get"].includes(arguments_[3] ?? ""));
  const prompts = (pane: string) => made.herdr.calls.filter((arguments_) => arguments_[3] === "prompt" && arguments_[4] === pane).map((arguments_) => String(arguments_[5]));
  const resumes = (pane: string) => prompts(pane).filter((text) => text.startsWith(RESUME_PROMPT));
  return { agentCalls, prompts, resumes };
}

function advancerOf(pool: Pool, move: MoveClock) {
  return async (ms: number) => {
    move(ms);
    await pool.tick();
    await poolWorkSettled();
  };
}

/** A clock a test moves: `now` reads it, `move` adds to it. */
function movableClock() {
  const clock = { now: T0 };
  const move = (ms: number): void => {
    clock.now += ms;
  };
  return { now: () => clock.now, move };
}

/** Restart reads a test moves: the boot id and herdr's start time. */
export function movableReads() {
  const held = { boot: "boot-1", herdr: "1" };
  const reads: RestartReads = { bootId: () => held.boot, herdrStart: () => held.herdr };
  const setHerdr = (start: string): void => {
    held.herdr = start;
  };
  return { held, reads, setHerdr };
}
