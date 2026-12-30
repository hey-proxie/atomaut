// @ts-check
/** The types the windowed-check steps judge with: the specs of each source, the sightings they read, and the outcomes they make. */
import type { ObserveFacts } from "./watch-model.types.ts";

/** What the readers read, and the clock, when a check is looked at. */
export type WatchLook = Readonly<{ facts: ObserveFacts; now: number }>;
