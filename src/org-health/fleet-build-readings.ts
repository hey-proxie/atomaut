import { MACHINERY_SIGNALS } from "./hold-and-rerun-readings.ts";
export type { CanarySample, CanaryState, FlagRecord, SignalReading } from "../ticket-mode/seat-prompt/canary-state.types.ts";
export { emptyCanaryState, machineryFlagOn, parseCanaryState } from "../ticket-mode/seat-prompt/canary-state.ts";

export const STANDARD_MACHINERY_SIGNALS: readonly string[] = Object.freeze(Object.values(MACHINERY_SIGNALS));
/** The signals no source in this tool reads yet: recorded as `null` every tick, so a change that names one is told it is UNKNOWN and not that it passed. */
export const UNSOURCED_MACHINERY_SIGNALS: readonly string[] = Object.freeze([MACHINERY_SIGNALS.INCIDENTS_NOT_REAL, MACHINERY_SIGNALS.RATE_LIMIT_REFUSALS]);
