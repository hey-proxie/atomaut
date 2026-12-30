/**
 * The command of a `budget run`, and how an interrupt ends it (HEY-610). A review ran out the host's memory after Ctrl-C ended only the outer side of two acceptance blocks: what they had started went on, with
 * no lease. So an interrupt goes to every process the command started, what is left after a grace gets `SIGKILL`, and only then is the lease given back.
 *
 * Lost output is an interrupt too (`output-loss.ts`). What the command started is `command-tree.ts`'s.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { constants } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";

import { attempt } from "../../../lib/attempt.ts";
import { RUN_ENV } from "../budget-arguments.ts";
import { CommandTree } from "./command-tree.ts";
import type { Act, Begun, Ending, Interruptible, Output, Settling, Spawn } from "./interrupted-command.types.ts";
import { LOST_OUTPUT_EXIT } from "./output-loss.ts";

/** How long what was interrupted has to end before it gets `SIGKILL`. */
const GRACE_MS = 5000;
const LOOK_MS = 100;
/** How many times what outlives a `SIGKILL` is sent it again: one that a disk holds cannot end. */
const KILL_LOOKS = 20;
const SIGNAL_EXIT_BASE = 128;
const NOT_STARTED_EXIT = 127;
const NOTHING: Act = () => {};
const FORWARDED = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
const OWN_SCORE = "/proc/self/oom_score_adj";

/**
 * Run `argv` on this process's terminal with `environment`, ending all it started when this process is interrupted, as `how` says; 128 + n for one ended by signal n.
 * THE SIGNALS ARE LISTENED FOR BEFORE THE COMMAND STARTS: one in between would end this process and leave the command running. A handler runs only on a later turn, when `interrupt` is there.
 */
export function runInterruptibly(argv: readonly string[], environment: NodeJS.ProcessEnv, how: Interruptible): Promise<number> {
  const [file = "", ...commandArguments] = argv;
  const stopSignals = onSignals((signal) => interrupt.begin(signal));
  const child = scoredAs(how.oomScore, () => spawn(file, commandArguments, { stdio: "inherit", env: environment }));
  const interrupt = new Interrupt(child, environment, how.graceMs ?? GRACE_MS);
  const stopListening = alsoOnLost(interrupt, how.output, stopSignals);
  return settled(interrupt, how, { code: codeOf(child, file), stopListening });
}

/**
 * The child that `start` spawns, born with the out-of-memory score `score` when one is given: this process takes it for the spawn and then its own back, so it outlives what it started and can say why that ended.
 * Where `/proc` does not take it, the command starts as it is.
 */
function scoredAs(score: number | undefined, start: Spawn): ChildProcess {
  const own = score === undefined ? null : takeScore(score);
  try {
    return start();
  } finally {
    if (own !== null) attempt(() => writeFileSync(OWN_SCORE, own));
  }
}

/** Give this process the score `score`, and answer the one it had; null when `/proc` does not take it. */
function takeScore(score: number): string | null {
  const own = attempt(() => readFileSync(OWN_SCORE, "utf8"));
  return own.ok && attempt(() => writeFileSync(OWN_SCORE, String(score))).ok ? own.value : null;
}

/** The exit status of the run whose command ends with `code`, once `interrupt` has ended all it began on and `stopRest` is done, after which `stopListening` is. */
async function settled(interrupt: Interrupt, { stopRest }: Interruptible, { code, stopListening }: Settling): Promise<number> {
  try {
    return await interrupt.settle(await code, stopRest);
  } finally {
    stopListening();
  }
}

/** How `child`, started as `file`, ended, as its exit code. */
const codeOf = (child: ChildProcess, file: string): Promise<number> => new Promise((done) => {
  child.on("error", (error) => done(notStarted(file, error)));
  child.on("close", (code, signal) => done(exitCodeOf(code, signal)));
});

/** Hand each signal that would end this process to `signalled` instead, until the answer is called. */
function onSignals(signalled: NodeJS.SignalsListener): Act {
  for (const signal of FORWARDED) process.on(signal, signalled);
  return () => {
    for (const signal of FORWARDED) process.off(signal, signalled);
  };
}

/** Begin `interrupt` when `output` is lost too, until the answer is called, which also calls `stopSignals`. */
function alsoOnLost(interrupt: Interrupt, output: Output, stopSignals: Act): Act {
  output.whenLost(() => interrupt.begin("SIGINT", LOST_OUTPUT_EXIT));
  return () => {
    output.whenLost(NOTHING);
    stopSignals();
  };
}

/** The interrupt of one command, `child`, started with `environment`: nothing until it begins. */
class Interrupt {
  private begun: Begun | null = null;
  private readonly child: ChildProcess;
  private readonly marker: string | null;
  private readonly graceMs: number;

  constructor(child: ChildProcess, environment: NodeJS.ProcessEnv, graceMs: number) {
    this.child = child;
    const run = environment[RUN_ENV];
    this.marker = run === undefined ? null : `${RUN_ENV}=${run}`;
    this.graceMs = graceMs;
  }

  /** The first time, send `signal` to the command and all it started. `answer` is the exit status in place of the command's. */
  begin(signal: NodeJS.Signals, answer: number | null = null): void {
    if (this.begun !== null) return;
    this.begun = { signal, answer, ended: endAll(new CommandTree(this.child, this.marker), { signal, graceMs: this.graceMs }) };
  }

  /** The exit status of the command that ended with `code`, once all it started has ended and `stopRest` is done, when it was interrupted. One that had to be killed answers as the interrupt's signal would, so it is not read as a kill to explain. */
  async settle(code: number, stopRest: Interruptible["stopRest"]): Promise<number> {
    if (this.begun === null) return code;
    const { signal, answer, ended } = this.begun;
    await ended;
    await stopRest?.();
    return answer ?? (code === exitCodeOf(null, "SIGKILL") ? exitCodeOf(null, signal) : code);
  }
}

/** Send `signal` to all of `tree`, and `SIGKILL` to what is left of it after `graceMs`. */
async function endAll(tree: CommandTree, { signal, graceMs }: Ending): Promise<void> {
  tree.send(signal);
  const deadline = Date.now() + graceMs;
  while (tree.isLeft() && Date.now() < deadline) await sleep(LOOK_MS);
  for (let looked = 0; tree.isLeft() && looked < KILL_LOOKS; looked += 1) {
    tree.send("SIGKILL");
    await sleep(LOOK_MS);
  }
}

/** A child's exit `code`, or 128 + n for one ended by the `signal` n. PURE. */
const exitCodeOf = (code: number | null, signal: NodeJS.Signals | null): number => code ?? SIGNAL_EXIT_BASE + (signal === null ? 0 : constants.signals[signal]);

/** Say that `file` did not start, for what `error` says. */
function notStarted(file: string, error: Error): number {
  process.stderr.write(`budget: ${file} did not start: ${error.message}\n`);
  return NOT_STARTED_EXIT;
}
