import type { Peaks } from "../host-pressure/peaks.types.ts";
import type { Sample } from "../host-pressure/sample.types.ts";
import type { Ask } from "./index.types.ts";

/** What says how few cores a suite may start on: the `--jobs` and `--min-jobs` its command named, and whether it is one process. */
export type LeaseNeeds = Readonly<Pick<Ask, "jobs" | "minJobs" | "single">>;

/** A suite's ask with its least cores and the learnt peaks. */
export type SuiteSizing = Readonly<{ ask: Ask; least: number; peaks: Peaks }>;

/** When a `suite` op asked, with the host and the learnt peaks as they are. */
export type SuiteAsked = Readonly<{ since: number; sample: Sample; peaks: Peaks }>;
