// @ts-check
/**
 * The wait for a quiet disk before the memory host tests (HEY-474).
 *
 * ONE QUIET LOOK IS NOT ENOUGH (HEY-551): a disk stalls again within seconds, and a host that was under pressure stays so until {@link QUIET_SAMPLES} samples in a row are quiet. So the wait takes as many.
 *
 * A look passes under HALF of the marks at which those tests refuse a host (HEY-502). A shared runner sits at a steady 2% and never gets much quieter, and the tests take their own look after the last one here, so a stall
 * has to double in between before one of them refuses.
 */
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

import { IO_FULL_MARK } from "../../src/ticket-mode/host-pressure/io-full-mark.ts";
import { IO_SOME_MARK } from "../../src/ticket-mode/host-pressure/io-some-mark.ts";
import { parsePsi } from "../../src/ticket-mode/host-pressure/psi.ts";
import { QUIET_SAMPLES } from "../../src/ticket-mode/host-pressure/quiet-samples.ts";
import type { Wait } from "./wait-for-quiet.types.ts";

/** The kernel's reading of how busy the disk is. */
export const DISK_PRESSURE = "/proc/pressure/io";
/** How many looks a memory host test takes at the most: two minutes of them. */
export const QUIET_LOOKS = 24;

const SHARE_OF_REFUSAL = 0.5;
const FULL_UNDER = IO_FULL_MARK * SHARE_OF_REFUSAL;
const SOME_UNDER = IO_SOME_MARK * SHARE_OF_REFUSAL;
const LOOK_EVERY_MS = 5000;

/** `parsePsi` reads a missing `full` line as no stall, which here would pass a disk nothing was read of. */
const FULL_LINE = /^full avg10=[\d.]+ avg60=[\d.]+ /m;

/** What the program does with its arguments `argv`, the pressure file and the count of looks: it prints the last quiet look, or the error, and sets the exit code. */
export async function main(argv: readonly string[]): Promise<void> {
  try {
    await reportQuiet(argv);
  } catch (error) {
    process.stderr.write(`::error::wait-for-quiet: ${(error as Error).message}\n`);
    process.exitCode = 1;
  }
}

/** Wait for up to `looks` looks at the file `pressure`, as the program was told, and print the last quiet one. */
async function reportQuiet([pressure, looks]: readonly string[]): Promise<void> {
  if (pressure === undefined) throw new Error("the pressure file, /proc/pressure/io, is missing");
  const lines = await waitForQuiet(pressure, Number(looks));
  process.stdout.write(`wait-for-quiet: the disk is quiet: ${lines}\n`);
}

/**
 * The lines of the look at `pressure` that is the {@link QUIET_SAMPLES}th quiet one in a row, of `looks` at the most, with `wait` between two. A busy look, or one that cannot read the file, starts the row again. Throws what the last look found when the row is not full by then.
 */
export async function waitForQuiet(pressure: string, looks: number, wait: Wait = sleep): Promise<string> {
  if (!Number.isSafeInteger(looks) || looks < QUIET_SAMPLES) throw new Error(`how many looks to take must be a whole number from ${QUIET_SAMPLES}`);
  let quietBefore = 0;
  for (let look = 1; look < looks; look += 1) {
    try {
      const lines = quietLines(pressure);
      quietBefore += 1;
      if (quietBefore === QUIET_SAMPLES) return lines;
    } catch {
      quietBefore = 0;
    }
    await wait(LOOK_EVERY_MS);
  }
  return lastQuietLines(pressure, quietBefore);
}

/** The lines of the last look there is, after `quietBefore` quiet ones in a row, when it fills the row. Throws what it found when it does not. */
function lastQuietLines(pressure: string, quietBefore: number): string {
  const lines = quietLines(pressure);
  const inRow = quietBefore + 1;
  if (inRow >= QUIET_SAMPLES) return lines;
  throw new Error(`the disk has not stayed quiet: ${inRow} of ${QUIET_SAMPLES} quiet looks in a row: ${lines}`);
}

/** The lines of the pressure file `pressure`, on one line, when one look at it finds the disk quiet. Throws when it does not, or the file cannot be read. */
function quietLines(pressure: string): string {
  const text = readFileSync(pressure, "utf8");
  const psi = parsePsi(text);
  if (psi === null || !FULL_LINE.test(text)) throw new Error(`${pressure} has no readable some and full lines`);
  const lines = text.trim().replaceAll("\n", "; ");
  if (psi.full.avg10 < FULL_UNDER && psi.some.avg10 < SOME_UNDER) return lines;
  throw new Error(`the disk is still busy: ${lines} (a look passes under some avg10 ${SOME_UNDER} and full avg10 ${FULL_UNDER})`);
}
