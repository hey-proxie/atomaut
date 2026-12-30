/**
 * The command of a `budget run`, and how an interrupt ends it (HEY-610). A review ran out the host's memory after Ctrl-C ended only the outer side of two acceptance blocks: what they had started went on, with
 * no lease. So an interrupt goes to every process the command started, what is left after a grace gets `SIGKILL`, and only then is the lease given back.
 *
 * LOST OUTPUT IS AN INTERRUPT. Whoever read it is gone, and no signal may ever come. A write that fails says so, and so does a pipe with no reader, which is looked for because a quiet command writes nothing.
 *
 * What the command started is `command-tree.ts`'s.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, constants as files, fstatSync, openSync } from "node:fs";
import { constants } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";

import { attempt } from "../../lib/attempt.ts";
import { RUN_ENV } from "./budget-arguments.ts";
import { CommandTree } from "./command-tree.ts";
import type { Act, Ending, FailingStream, Interruptible, Output, OutputWatch, ReaderLook, Settling, WriteFailed } from "./interrupted-command.types.ts";

/** How `budget run` answers for a command whose output was lost. */
export const LOST_OUTPUT_EXIT = 130;
/** How long what was interrupted has to end before it gets `SIGKILL`. */
const GRACE_MS = 5000;
const LOOK_MS = 100;
/** How often the output's readers are looked for. */
const READER_LOOK_MS = 500;
/** How many times what outlives a `SIGKILL` is sent it again: one that a disk holds cannot end. */
const KILL_LOOKS = 20;
const SIGNAL_EXIT_BASE = 128;
const NOT_STARTED_EXIT = 127;
const FORWARDED = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
const LOST_CODES = new Set(["EPIPE", "EIO"]);
const STANDARD_OUTPUTS = [1, 2];

const NOTHING: Act = () => {};

/** An output that is never lost, for a caller that does not watch it. */
export const UNWATCHED: Output = { whenLost: () => {} };

/** Watch this process's output, as `watch` stands in for it. Until a command takes over (`whenLost`), a lost output ends this process, which gives back its lease, or withdraws its wait, with the connection. */
export function watchOutput(watch: OutputWatch = {}): Output {
  let act = watch.abandon ?? abandonRun;
  let isLost = false;
  onLoss(watch, () => {
    if (isLost) return;
    isLost = true;
    act();
  });
  return { whenLost: (next) => void (act = next, isLost && next()) };
}

const abandonRun: Act = () => process.exit(LOST_OUTPUT_EXIT);

/** Call `lose` each time the output shows it is lost: a write to one of the `streams` fails, or a look finds `isReaderGone`. */
function onLoss({ streams = [process.stdout, process.stderr] as readonly FailingStream[], isReaderGone = isAnyReaderGone }: OutputWatch, lose: Act): void {
  lookForReader(isReaderGone, lose);
  const failed: WriteFailed = (error) => {
    if (!LOST_CODES.has(error.code ?? "")) throw error;
    lose();
  };
  for (const stream of streams) stream.on("error", failed);
}

/** Call `lose` once a look, made now and then, finds `isReaderGone`. */
function lookForReader(isReaderGone: ReaderLook, lose: Act): void {
  const look = setInterval(() => {
    if (!isReaderGone()) return;
    clearInterval(look);
    lose();
  }, READER_LOOK_MS);
  look.unref();
}

const isAnyReaderGone = (): boolean => STANDARD_OUTPUTS.some(hasNoReader);

/** Whether the pipe at the descriptor `fd` of this process has no reader left: opening it again to write, without waiting, is then refused. False for what is no pipe, and where there is no `/proc`. */
export function hasNoReader(fd: number): boolean {
  const found = attempt(() => fstatSync(fd).isFIFO());
  if (!found.ok || !found.value) return false;
  const opened = attempt(() => openSync(`/proc/self/fd/${fd}`, files.O_WRONLY | files.O_NONBLOCK));
  if (opened.ok) closeSync(opened.value);
  return !opened.ok && (opened.error as NodeJS.ErrnoException).code === "ENXIO";
}

/** Run `argv` on this process's terminal with `environment`, ending all it started when this process is interrupted, as `how` says; 128 + n for one ended by signal n. */
export function runInterruptibly(argv: readonly string[], environment: NodeJS.ProcessEnv, how: Interruptible): Promise<number> {
  const [file = "", ...commandArguments] = argv;
  const child = spawn(file, commandArguments, { stdio: "inherit", env: environment });
  const interrupt = new Interrupt(child, environment, how.graceMs ?? GRACE_MS);
  const stopListening = listen(interrupt, how.output);
  return settled(interrupt, how, { code: codeOf(child, file), stopListening });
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

/** Begin `interrupt` on each signal that would end this process, and when `output` is lost, until the answer is called. */
function listen(interrupt: Interrupt, output: Output): Act {
  const signalled = (signal: NodeJS.Signals): void => interrupt.begin(signal);
  for (const signal of FORWARDED) process.on(signal, signalled);
  output.whenLost(() => interrupt.begin("SIGINT", LOST_OUTPUT_EXIT));
  return () => {
    output.whenLost(NOTHING);
    for (const signal of FORWARDED) process.off(signal, signalled);
  };
}

/** The interrupt of one command, `child`, started with `environment`: nothing until it begins. */
class Interrupt {
  private ending: Promise<void> | null = null;
  private answer: number | null = null;
  private signal: NodeJS.Signals | null = null;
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
    if (this.ending !== null) return;
    this.answer = answer;
    this.signal = signal;
    this.ending = endAll(new CommandTree(this.child, this.marker), { signal, graceMs: this.graceMs });
  }

  /** The exit status of the command that ended with `code`, once all it started has ended and `stopRest` is done, when it was interrupted. One that had to be killed answers as the interrupt's signal would, so it is not read as a kill to explain. */
  async settle(code: number, stopRest: Interruptible["stopRest"]): Promise<number> {
    if (this.ending === null || this.signal === null) return code;
    await this.ending;
    await stopRest?.();
    return this.answer ?? (code === exitCodeOf(null, "SIGKILL") ? exitCodeOf(null, this.signal) : code);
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
