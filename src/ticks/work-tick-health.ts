/** What the old tick recorded about itself, as the gate and the weekly report still read it. Nothing writes these files now. */
export { TICK_KILLED, TICK_OVERRAN, TICK_RECORD_WINDOW_MS, TICK_SLOW_SECONDS, isSlowTick, overranWakesOf, parseCostLines, percentile, tickHealthLine, tickHealthOf, tickRecordOf, isTickWallHigh } from "../work-tick-health/tick-reading.ts";
export { readTickRecordState, tickRecordUnwrittenLine } from "../work-tick-health/tick-record-state.ts";

/** The record's own state, beside the wake ledger: the standing comment's id, and whether the last write was refused. */
export const TICK_RECORD_FILE = "tick-record.json";

/** The cost file beside the wake ledger: one line per tick. */
export const TICK_COST_FILE = "tick-cost.jsonl";
