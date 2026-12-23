// @ts-check
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** The window the rate is kept over. */
export const WINDOW_MS = 60 * 60 * 1000;
/** The file the snapshot is written to, in the state folder: doctor, in another process, reads it there. */
export const CALLS_FILE = "linear-calls.json";
/** The longest a snapshot goes unwritten while calls are made. */
const WRITE_EVERY_MS = 15_000;
/** A failure is written sooner, so doctor sees a bad hour as it starts. */
const WRITE_AFTER_FAILURE_MS = 1_000;
/** The rate doctor flags: more than one failure in a hundred calls. */
export const FLAGGED_FAILURES = 1;
export const PER_CALLS = 100;

/** What the board wrote: when, over how long, and how many attempts were made and failed. */
export type CallCounts = Readonly<{ at: number; windowMs: number; calls: number; failures: number }>;

/** The log of attempts: `record` each, `counts` what the window holds. */
export type CallLog = Readonly<{ record: (failed: boolean) => CallCounts }>;

/**
 * Whether `counts` is a rate to flag: more than one failure in a hundred calls, so two or more failures, and more than a hundredth of the calls. PURE.
 * A rate this high means the connections are bad even though nothing visibly broke.
 * @param counts the calls made in the window and the failures among them
 * @param counts.calls the attempts made in the window
 * @param counts.failures the attempts that failed in the window
 */
export const isFlagged = ({ calls, failures }: Pick<CallCounts, "calls" | "failures">): boolean => failures > FLAGGED_FAILURES && failures * PER_CALLS > calls * FLAGGED_FAILURES;

/**
 * `counts` as a person reads it: `2 of 140 calls failed in the last hour (1.4%)`. PURE.
 * @param counts the calls made in the window and the failures among them
 * @param counts.calls the attempts made in the window
 * @param counts.failures the attempts that failed in the window
 */
export const describeCounts = ({ calls, failures }: Pick<CallCounts, "calls" | "failures">): string =>
  `${failures} of ${calls} calls failed in the last hour${calls === 0 ? "" : ` (${(failures * 100 / calls).toFixed(1)}%)`}`;

/** The snapshot as written, or null when `text` is none. PURE. */
export function readCounts(text: string): CallCounts | null {
  try {
    return countsIn(JSON.parse(text) as Partial<CallCounts> | null);
  } catch {
    return null;
  }
}

/** `found` as a snapshot when all four of its figures are finite numbers, else null. PURE. */
function countsIn(found: Partial<CallCounts> | null): CallCounts | null {
  const numbers = [found?.at, found?.windowMs, found?.calls, found?.failures];
  return numbers.every((n) => typeof n === "number" && Number.isFinite(n)) ? found as CallCounts : null;
}

/**
 * A log kept over {@link WINDOW_MS}, written to `<stateDir>/linear-calls.json` at most every {@link WRITE_EVERY_MS} (and at once for the first). An empty `stateDir` writes nothing. A write that fails is not the
 * call's: the count goes on in memory. Every attempt of a call is counted, so a failure that a retry then covers still shows.
 * @param options the log's settings
 * @param options.stateDir the state folder the snapshot is written to
 * @param options.now the clock, in milliseconds, that dates each attempt
 * @param options.write the function that writes the snapshot file
 */
export function callLog({ stateDir, now = Date.now, write = writeFileSync }: Readonly<{ stateDir: string; now?: () => number; write?: typeof writeFileSync }>): CallLog {
  const attempts: { at: number; failed: boolean }[] = [];
  const keep = snapshotKeeper(stateDir, write);
  return {
    record(failed) {
      const counts = countAttempt(attempts, { at: now(), failed });
      keep(counts, failed);
      return counts;
    },
  };
}

function countAttempt(attempts: { at: number; failed: boolean }[], attempt: { at: number; failed: boolean }): CallCounts {
  const { at } = attempt;
  attempts.push(attempt);
  while (attempts.length > 0 && attempts[0].at <= at - WINDOW_MS) attempts.shift();
  return { at, windowMs: WINDOW_MS, calls: attempts.length, failures: attempts.filter((each) => each.failed).length };
}

function snapshotKeeper(stateDir: string, write: typeof writeFileSync): (counts: CallCounts, failed: boolean) => void {
  let wrote = Number.NEGATIVE_INFINITY;
  return (counts, failed) => {
    if (stateDir !== "" && counts.at - wrote >= (failed ? WRITE_AFTER_FAILURE_MS : WRITE_EVERY_MS)) {
      wrote = counts.at;
      writeWherePossible(stateDir, counts, write);
    }
  };
}

function writeWherePossible(stateDir: string, counts: CallCounts, write: typeof writeFileSync): void {
  try {
    writeCounts(join(stateDir, CALLS_FILE), counts, write);
  } catch {
    // eslint-disable-next-line clean-code-book/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // the count is for a person to read: a state folder that cannot be written does not fail a call
  }
}

/** Writes `counts` to `file` with `write`, making its folder first. THROWS when it cannot. */
function writeCounts(file: string, counts: CallCounts, write: typeof writeFileSync): void {
  mkdirSync(dirname(file), { recursive: true });
  write(file, `${JSON.stringify(counts)}\n`);
}
