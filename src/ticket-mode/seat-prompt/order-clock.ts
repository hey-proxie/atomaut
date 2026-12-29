/**
 * The clock of a seat's last order: when the seat was last sent one, which decides whether its context is kept.
 *
 * @module
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { ClockNow, OrderClock } from "./order-clock.types.ts";

/** What a caller that has no record directory hands the decision: nothing is known, so every standing seat is cleared. */
export const NO_CLOCK: OrderClock = { now: Date.now, lastOrderAt: () => null, recordOrder: () => {} };

export const lastOrderFile = (directory: string, label: string) => join(directory, `last-order-${label.replaceAll(/[^\w.-]/g, "_")}`);

/**
 * An absent or unreadable record is "cannot tell", never "long ago" and never "just now".
 *
 * @param directory where the per-seat records live (the ledger's directory)
 * @param now the clock the records are stamped with, `Date.now` by default
 * @param stateDirectory where `<label>.md` state files live; beside `directory`, as `state/`, unless a caller says otherwise
 */
export function orderClockIn(directory: string, now: ClockNow = Date.now, stateDirectory: string = join(dirname(directory), "state")): OrderClock {
  return {
    now,
    stateFile: (label) => join(stateDirectory, `${label.replaceAll(/[^\w.-]/g, "_")}.md`),
    lastOrderAt: (label) => lastOrderAtIn(directory, label),
    recordOrder: (label) => recordOrderIn(directory, now, label),
  };
}

function lastOrderAtIn(directory: string, label: string): number | null {
  try {
    const at = Number(readFileSync(lastOrderFile(directory, label), "utf8").trim());
    return Number.isFinite(at) && at > 0 ? at : null;
  } catch { return null; }
}

function recordOrderIn(directory: string, now: ClockNow, label: string): void {
  try {
    mkdirSync(directory, { recursive: true });
    writeFileSync(lastOrderFile(directory, label), `${now()}\n`);
  } catch (error) {
    process.stderr.write(`the order to ${label} WAS delivered, but its time could not be recorded in ${directory} `
      + `(${String((error as Partial<Error> | null)?.message ?? error).split("\n", 1)[0].slice(0, 120)}), so the next order clears. Do not send it again.\n`);
  }
}
