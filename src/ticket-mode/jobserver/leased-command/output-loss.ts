/**
 * LOST OUTPUT IS AN INTERRUPT (HEY-610). Whoever read the output of a `budget run` is gone, and no signal may ever come. A write that fails says so, and so does a pipe with no reader, which is looked for
 * because a quiet command writes nothing.
 */
import { closeSync, constants as files, fstatSync, openSync } from "node:fs";

import { attempt } from "../../../lib/attempt.ts";
import type { Act, FailingStream, Output, OutputWatch, ReaderLook, WriteFailed } from "./interrupted-command.types.ts";

/** How `budget run` answers for a command whose output was lost. */
export const LOST_OUTPUT_EXIT = 130;
/** How often the output's readers are looked for. */
const READER_LOOK_MS = 500;
const LOST_CODES = new Set(["EPIPE", "EIO"]);
const STANDARD_OUTPUTS = [1, 2];

const NOTHING: Act = () => {};

/** An output that is never lost, for a caller that does not watch it. */
export const UNWATCHED: Output = { whenLost: NOTHING };

/** Watch this process's output, as `watch` stands in for it. Until a command takes over (`whenLost`), a lost output ends this process, which gives back its lease, or withdraws its wait, with the connection. */
export function watchOutput(watch: OutputWatch = {}): Output {
  const loss = new Loss(watch.abandon ?? abandonRun);
  onLoss(watch, () => loss.happen());
  return { whenLost: (next) => loss.hand(next) };
}

/** A loss that happens once, and what is done then, or at once by whoever takes over after it. */
class Loss {
  private isLost = false;
  private act: Act;

  constructor(act: Act) {
    this.act = act;
  }

  happen(): void {
    if (this.isLost) return;
    this.isLost = true;
    this.act();
  }

  hand(next: Act): void {
    this.act = next;
    if (this.isLost) next();
  }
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
function hasNoReader(fd: number): boolean {
  const found = attempt(() => fstatSync(fd).isFIFO());
  if (!found.ok || !found.value) return false;
  const opened = attempt(() => openSync(`/proc/self/fd/${fd}`, files.O_WRONLY | files.O_NONBLOCK));
  if (opened.ok) closeSync(opened.value);
  return !opened.ok && (opened.error as NodeJS.ErrnoException).code === "ENXIO";
}
