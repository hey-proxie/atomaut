// @ts-check
/**
 * The wait for a quiet disk before the memory host tests (HEY-474).
 *
 * A look passes under HALF of the marks at which those tests refuse a host (HEY-502). A shared runner sits at a steady 2% and never gets much quieter, and the tests take their own look after the last one here, so a stall
 * has to double in between before one of them refuses.
 */
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

import { IO_FULL_MARK } from "../../src/ticket-mode/host-pressure/io-full-mark.ts";
import { IO_SOME_MARK } from "../../src/ticket-mode/host-pressure/io-some-mark.ts";
import { parsePsi } from "../../src/ticket-mode/host-pressure/psi.ts";
import type { Wait } from "./wait-for-quiet.types.ts";

const SHARE_OF_REFUSAL = 0.5;
const FULL_UNDER = IO_FULL_MARK * SHARE_OF_REFUSAL;
const SOME_UNDER = IO_SOME_MARK * SHARE_OF_REFUSAL;
const LOOK_EVERY_MS = 5000;

/** `parsePsi` reads a missing `full` line as no stall, which here would pass a disk nothing was read of. */
const FULL_LINE = /^full avg10=[\d.]+ avg60=[\d.]+ /m;

/** What the program does with its arguments `argv`, the pressure file and the count of looks: it prints the quiet look, or the error, and sets the exit code. */
export async function main(argv: readonly string[]): Promise<void> {
  try {
    await reportQuiet(argv);
  } catch (error) {
    process.stderr.write(`::error::wait-for-quiet: ${(error as Error).message}\n`);
    process.exitCode = 1;
  }
}

/** Wait for up to `looks` looks at the file `pressure`, as the program was told, and print the quiet one. */
async function reportQuiet([pressure, looks]: readonly string[]): Promise<void> {
  if (pressure === undefined) throw new Error("the pressure file, /proc/pressure/io, is missing");
  const lines = await waitForQuiet(pressure, Number(looks));
  process.stdout.write(`wait-for-quiet: the disk is quiet: ${lines}\n`);
}

/**
 * The lines of the first quiet look at `pressure`, of `looks` at the most, with `wait` between two. A look that cannot read the file is not a quiet one, and the next still follows. Throws what the last look found when none is quiet.
 */
export async function waitForQuiet(pressure: string, looks: number, wait: Wait = sleep): Promise<string> {
  if (!Number.isSafeInteger(looks) || looks < 1) throw new Error("how many looks to take must be a whole number from 1");
  for (let look = 1; look < looks; look += 1) {
    try {
      return quietLines(pressure);
    } catch {
      await wait(LOOK_EVERY_MS);
    }
  }
  return quietLines(pressure);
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
