/**
 * What the work tick asks about the chairman's path BEFORE it starts `messaging:selftest`: the self-test's state file, and whether a child is worth spawning.
 * A LEAF, `node:` IMPORTS AND `ledger-path.ts` ONLY. `wake/release-line-and-seats.ts` reads it every tick; read from `selftest.ts`, which drives the whole inbound path, it held row mode and
 * the messaging modules in one import cycle, and `check:changed` selected the tests of both for a change to either (HEY-80). `selftest.ts` re-exports these names.
 *
 * @module
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { defaultLedgerPath } from "../ledger/ledger-path.ts";

/** How long a queued entry may wait for its seat to take it; the measurement behind the number is in `selftest.ts`'s header. */
export const TAKEN_WITHIN_MS = 10 * 60_000;
/** After a red run the next is not started sooner than the bound: a stuck seat must not be handed one more order per two-minute tick. */
export const RETRY_AFTER_MS = TAKEN_WITHIN_MS;
export const SELFTEST_LEDGER_FILE = "selftest-ledger.jsonl";
export const SELFTEST_STATE_FILE = "selftest-state.json";
const MS_PER_SECOND = 1000;

/** What the state file holds between ticks. */
export interface SelftestState {
  lastPassed: string | null;
  decidedFor: string | null;
  lastAttemptAt: number | null;
  lastRed: string | null;
  lastReported: string | null;
  pending: Record<string, any> | null;
}

/** Whether to spawn the self-test, and the line to print when not spawning says something. */
export interface SelftestSpawn {
  spawn: boolean;
  line: string | null;
}

/**
 * THE TICK'S OWN QUESTION, before it spends a child process: is there anything for `--tick` to do? A quiet tick (every tick but the first after a release that matters) answers from the
 * state file and the tag alone, with no `node` started. `line` is the one line a red repeats on every tick until the retry, which is how a failure stays in the journal between runs.
 *
 * @param reading what the tick knows
 * @param reading.state the state file's reading
 * @param reading.current the release the checkout is at, or null at no release tag
 * @param reading.now the time now, in milliseconds
 */
export function worthAChild({ state, current, now }: { state: SelftestState; current: string | null; now: number }): SelftestSpawn {
  if (state.pending !== null) return { spawn: true, line: null };
  if (isSettledFor(state, current)) return { spawn: false, line: null };
  if (state.lastAttemptAt !== null && now - state.lastAttemptAt < RETRY_AFTER_MS) return { spawn: false, line: backingOffLine(state, { current, waitMs: RETRY_AFTER_MS - (now - state.lastAttemptAt) }) };
  return { spawn: true, line: null };
}

function isSettledFor(state: SelftestState, current: string | null): boolean {
  return current === null || state.lastPassed === current || state.decidedFor === current;
}

function backingOffLine(state: SelftestState, { current, waitMs }: { current: string | null; waitMs: number }): string {
  const stage = state.lastRed ? ` at ${state.lastRed}` : "";
  return `messaging selftest still RED${stage} for ${current}; retrying after ${Math.ceil(waitMs / MS_PER_SECOND)} s`;
}

/**
 * The state file at `path`; one that does not exist yet reads as empty. Any other failure THROWS.
 *
 * @param path the state file
 */
export function readState(path: string): SelftestState {
  const empty = { lastPassed: null, decidedFor: null, lastAttemptAt: null, lastRed: null, lastReported: null, pending: null };
  try {
    return { ...empty, ...JSON.parse(readFileSync(path, "utf8")) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return empty;
    throw new Error(`${path} is not readable as the self-test's state`, { cause: error });
  }
}

/**
 * Where the self-test keeps its own ledger and state, beside the messaging ledger of the account at `home`.
 *
 * @param home the account's home directory
 */
export function selftestPaths(home: string): { ledger: string; state: string } {
  const directory = dirname(defaultLedgerPath(home));
  return { ledger: join(directory, SELFTEST_LEDGER_FILE), state: join(directory, SELFTEST_STATE_FILE) };
}
