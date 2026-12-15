/**
 * The canary state file and the machinery flags it holds (HEY-91): where it is, how it is read, and whether a flag is on.
 *
 * Moved, unchanged, from `org-health/fleet-build-readings.ts`, `org-health/claim-and-tick-readings.ts`, `work-gate/causes/pr-ejected.ts` and `work-gate/vocabulary.ts`.
 *
 * @module
 */

import { existsSync, readFileSync } from "node:fs";
import { CANARY_STATE_NAME, stateEntryPath } from "../../host-config.ts";

/** Where the org's runtime state lives -- beside `wake.ts`'s ledger, which defaults to the same directory. */
export const REVIEWER_STATE_DIR = stateEntryPath("");

export const CANARY_STATE_FILE = CANARY_STATE_NAME;

/**
 * One tick's reading of each signal over the span `from`..`to`; `null` is "not read", never zero. `held` (a11ign#5497) is set when the account pause held Claude work at
 * that tick: a stock read in a held hour is the pause's doing, not the norm, so that hour is no baseline.
 */
export type CanarySample = { from: number, to: number, values: Record<string, number | null>, held?: true };

export type SignalReading = { signal: string, status: "degraded" | "ok" | "unknown", before: number | null, after: number, detail: string };

export type FlagRecord = {
  on: boolean, signals: string[], onAt: number | null, verdict: "watching" | "passed" | "reverted" | null, decidedAt: number | null, readings: SignalReading[], incident: string | null,
};

export type CanaryState = { flags: Record<string, FlagRecord>, samples: CanarySample[], memo: Record<string, number> };

export const emptyCanaryState = (): CanaryState => ({ flags: {}, samples: [], memo: {} });

/** @returns whether a flag is ON: a flag nobody turned on, or one the gate turned off, is OFF. Absence of the record is OFF, so a change reads `false` until it is switched on. */
export const machineryFlagOn = (state: CanaryState, name: string): boolean => state.flags[name]?.on === true;

/** The flag's state, read from the state directory; absent, unreadable or malformed is OFF, and a malformed file is said so it is not a silent default. */
export function readReenqueueState(dir: string = REVIEWER_STATE_DIR, log: (line: string) => void = (line) => process.stderr.write(line)): CanaryState {
  const path = `${dir}/${CANARY_STATE_FILE}`;
  if (!existsSync(path)) return emptyCanaryState();
  try {
    return parseCanaryState(readFileSync(path, "utf8"));
  } catch (error) {
    log(`queue.reenqueueEjected: ${CANARY_STATE_FILE} is unreadable (${String((error as Error).message).split("\n")[0]}); the flag reads OFF.\n`);
    return emptyCanaryState();
  }
}

/** @returns the state of a file's text; an absent file is empty, and one that is not the shape THROWS (a state read wrong would forget a flag that is on). */
export function parseCanaryState(text: string | null): CanaryState {
  if (text === null || text.trim() === "") return emptyCanaryState();
  const raw = JSON.parse(text) as Partial<CanaryState>;
  const isMalformedFlags = typeof raw !== "object" || raw === null || typeof raw.flags !== "object";
  if (isMalformedFlags || !Array.isArray(raw.samples)) throw new Error(`${CANARY_STATE_FILE} is not { flags, samples, memo }`);
  return { flags: raw.flags ?? {}, samples: raw.samples, memo: raw.memo ?? {} };
}
