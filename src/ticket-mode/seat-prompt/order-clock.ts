/**
 * The clock of a seat's last order: when the seat was last sent one, which decides whether its context is kept.
 *
 * @module
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * WHEN THE SEAT'S LAST ORDER LANDED, for a decision that must read the clock and not a transcript: one file per seat in a directory the caller names, written only after a prompt landed ({@link orderClockIn}). A DIRECTORY THE CALLER NAMES, NEVER A DEFAULT: a test that delivers to `ceo` would otherwise stamp the host's real record and keep the real `ceo`'s window. Without a clock the answer is "cannot tell", which is a clear. `stateFile` is where the seat's own end-of-wake state lives, `null` when the caller names no directory for it.
 */
export type OrderClock = { now: () => number, lastOrderAt: (label: string) => number | null, recordOrder: (label: string) => void, stateFile?: (label: string) => string | null };

/** What a caller that has no record directory hands the decision: nothing is known, so every standing seat is cleared. */
export const NO_CLOCK = { now: Date.now, lastOrderAt: () => null, recordOrder: () => {} };

export const lastOrderFile = (dir: string, label: string) => join(dir, `last-order-${label.replaceAll(/[^\w.-]/g, "_")}`);

/**
 * An absent or unreadable record is "cannot tell", never "long ago" and never "just now".
 *
 * @param dir where the per-seat records live (the ledger's directory)
 * @param now the clock the records are stamped with, `Date.now` by default
 * @param stateDir where `<label>.md` state files live; beside `dir`, as `state/`, unless a caller says otherwise
 */
export function orderClockIn(dir: string, now: () => number = Date.now, stateDir: string = join(dirname(dir), "state")): OrderClock {
  return {
    now,
    stateFile: (label) => join(stateDir, `${label.replaceAll(/[^\w.-]/g, "_")}.md`),
    lastOrderAt: (label) => lastOrderAtIn(dir, label),
    recordOrder: (label) => recordOrderIn(dir, now, label),
  };
}

function lastOrderAtIn(dir: string, label: string): number | null {
  try {
    const at = Number(readFileSync(lastOrderFile(dir, label), "utf8").trim());
    return Number.isFinite(at) && at > 0 ? at : null;
  } catch { return null; }
}

function recordOrderIn(dir: string, now: () => number, label: string): void {
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(lastOrderFile(dir, label), `${now()}\n`);
  } catch (err: any) {
    process.stderr.write(`the order to ${label} WAS delivered, but its time could not be recorded in ${dir} `
      + `(${String(err?.message ?? err).split("\n")[0].slice(0, 120)}), so the next order clears. Do not send it again.\n`);
  }
}
