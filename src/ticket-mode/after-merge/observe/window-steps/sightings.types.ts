// @ts-check
import type { WindowedSpec } from "../watch-model.types.ts";

/** The windowed specs whose source is a list of sightings: every one but the four with a reader of their own. */
export type SightingSpec = Exclude<WindowedSpec, { kind: "release-assets" | "stack-merge" | "ci-total" | "loop-hour" }>;

/** The `run-log` spec of a check. */
export type RunLogSpec = Extract<WindowedSpec, { kind: "run-log" }>;

/** The `merge-queue` spec of a check. */
export type MergeQueueSpec = Extract<WindowedSpec, { kind: "merge-queue" }>;

/** The `doctor` spec of a check. */
export type DoctorSpec = Extract<WindowedSpec, { kind: "doctor" }>;
