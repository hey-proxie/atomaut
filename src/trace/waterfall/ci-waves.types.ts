/**
 * The shapes the check-run waves of a pull request are read into.
 */
import type { TraceEvent } from "../store.ts";

/** One head's check-run waves, in the order its checks ran. */
export type ShaWaves = { sha: string; waves: TraceEvent[][]; };
