// @ts-check
/** The types the windowed-check steps judge with: the specs of each source, the sightings they read, and the outcomes they make. */
import type { ObserveFacts, Sighting, Watch, WindowedSpec } from "./watch-model.types.ts";

/** The windowed specs whose source is a list of sightings: every one but the four with a reader of their own. */
export type SightingSpec = Exclude<WindowedSpec, { kind: "release-assets" | "stack-merge" | "ci-total" | "loop-hour" }>;

/** The `release-assets` spec of a check. */
export type ReleaseAssetsSpec = Extract<WindowedSpec, { kind: "release-assets" }>;

/** The `run-log` spec of a check. */
export type RunLogSpec = Extract<WindowedSpec, { kind: "run-log" }>;

/** The `merge-queue` spec of a check. */
export type MergeQueueSpec = Extract<WindowedSpec, { kind: "merge-queue" }>;

/** The `doctor` spec of a check. */
export type DoctorSpec = Extract<WindowedSpec, { kind: "doctor" }>;

/** What a release-assets step judges: its spec, the watch of the check, what the readers read and the clock. */
export type ReleaseStep = Readonly<{ spec: ReleaseAssetsSpec; watch: Watch; facts: ObserveFacts; now: number }>;

/** What a sighting step judges: its spec, the watch of the check, what the readers read and the clock. */
export type SightingStep = Readonly<{ spec: SightingSpec; watch: Watch; facts: ObserveFacts; now: number }>;

/** What a window that may have closed is judged with: its watch, its written length, the clock and why the board could not say. */
export type ClosingStep = Readonly<{ watch: Watch; windowMs: number; now: number; why: string }>;

/** What an `absent` window is judged with once its look is done: the first breach, the clock and what the readers read. */
export type AbsentLook = Readonly<{ breach: Sighting | undefined; now: number; facts: ObserveFacts }>;

/** The sightings a look adds to a window: the fresh ones, and the baseline the window keeps. */
export type FreshSightings = Readonly<{ fresh: Sighting[]; baseline: string[] }>;

/** What the readers read, and the clock, when a check is looked at. */
export type WatchLook = Readonly<{ facts: ObserveFacts; now: number }>;
