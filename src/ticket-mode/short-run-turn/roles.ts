// @ts-check
/**
 * The roles of the short runs (HEY-284), on their own so the queue view, which the request thread serves, loads nothing that spawns to read them. PURE.
 */
import { isCheckRun } from "../after-merge/verify/check-runs.ts";
import type { Entry, WriterRun } from "../queue/queue-entries-and-outcomes.ts";

/** Whether the run of `entry` is the deciding agent's round of a stand-off: short work, unlike a worker's round. PURE. */
export const isDecidingRound = (entry: Entry): boolean => entry.talk !== true && entry.review !== undefined && entry.standoff?.stage === "planner";

/** The role of the new-ticket or check run `run`. PURE. */
export const writerRole = (run: WriterRun): string => (isCheckRun(run.mode) ? "verifier" : "writer");
