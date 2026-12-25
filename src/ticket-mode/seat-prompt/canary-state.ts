/**
 * The canary state file and the machinery flags it holds (HEY-91): where it is, how it is read, and whether a flag is on.
 *
 * Moved, unchanged, from `org-health/fleet-build-readings.ts`, `org-health/claim-and-tick-readings.ts`, `work-gate/causes/pr-ejected.ts` and `work-gate/vocabulary.ts`.
 *
 * @module
 */

import { CANARY_STATE_NAME } from "../../host/host-config.ts";
import type { CanaryState } from "./canary-state.types.ts";

export const CANARY_STATE_FILE = CANARY_STATE_NAME;

export const emptyCanaryState = (): CanaryState => ({ flags: {}, samples: [], memo: {} });

/**
 * Whether a flag is ON: a flag nobody turned on, or one the gate turned off, is OFF. Absence of the record is OFF, so a change reads `false` until it is switched on.
 * @param state the canary state as it was read
 * @param name the flag's name
 * @returns whether the flag is on
 */
// eslint-disable-next-line unicorn/consistent-boolean-name -- a function that answers whether a flag is on, named for the flag it reads; the rule does not reach a function and the name is used in 45 files
export const machineryFlagOn = (state: CanaryState, name: string): boolean => state.flags[name]?.on === true;

/**
 * The state of a file's text; an absent file is empty, and one that is not the shape THROWS (a state read wrong would forget a flag that is on).
 * @param text the file's text, or null when the file is absent
 * @returns the state the text holds
 */
export function parseCanaryState(text: string | null): CanaryState {
  if (text === null || text.trim() === "") return emptyCanaryState();
  const raw = JSON.parse(text) as Partial<CanaryState>;
  const isMalformedFlags = typeof raw !== "object" || raw === null || typeof raw.flags !== "object";
  if (isMalformedFlags || !Array.isArray(raw.samples)) throw new Error(`${CANARY_STATE_FILE} is not { flags, samples, memo }`);
  return { flags: raw.flags ?? {}, samples: raw.samples, memo: raw.memo ?? {} };
}
