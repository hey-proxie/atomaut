// @ts-check
import type { ObserveFacts, Sighting, Watch } from "../watch-model.types.ts";
import type { SightingSpec } from "./sightings.types.ts";

/** What a sighting step judges: its spec, the watch of the check, what the readers read and the clock. */
export type SightingStep = Readonly<{ spec: SightingSpec; watch: Watch; facts: ObserveFacts; now: number }>;

/** What an `absent` window is judged with once its look is done: the first breach, the clock and what the readers read. */
export type AbsentLook = Readonly<{ breach: Sighting | undefined; now: number; facts: ObserveFacts }>;

/** The sightings a look adds to a window: the fresh ones, and the baseline the window keeps. */
export type FreshSightings = Readonly<{ fresh: Sighting[]; baseline: string[] }>;
