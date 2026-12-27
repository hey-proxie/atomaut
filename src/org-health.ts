/** The unqueued bound and the switch of one machinery flag, which `machinery:flag` writes. */
import { STANDARD_MACHINERY_SIGNALS, type CanaryState, type FlagRecord } from "./org-health/fleet-build-readings.ts";
import type { MachineryFlagChange } from "./org-health.types.ts";

/** How long a green, approved pull request may stand unqueued before it counts toward `approved-unqueued` (the row's figure). */
export const UNQUEUED_MINUTES = 15;

/** Turn the flag `name` on (`on`) or off in `state`, watching `signals`. Turning it ON starts a fresh canary (`onAt` is set by the gate's next tick, which is when the hour begins). PURE. */
export function withMachineryFlag(state: CanaryState, { name, on, signals = STANDARD_MACHINERY_SIGNALS }: MachineryFlagChange): CanaryState {
  const record: FlagRecord = { on, signals: [...signals], onAt: null, verdict: null, decidedAt: null, readings: [], incident: null };
  return { ...state, flags: { ...state.flags, [name]: record } };
}
