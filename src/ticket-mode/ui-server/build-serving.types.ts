import type { UiSource } from "../../install/update/ui-asset.types.ts";

/** The options of healing the build: how often, the clock, the scheduler, the log and the UI source. */
export type HealBuildOptions = { everyMs?: number; now?: () => number; later?: (work: () => void) => unknown; log?: (line: string) => void; ui?: UiSource };

/** Where a build is looked for, whether none is there, and what to heal it with. */
export type BuildOptions = { candidates: readonly string[]; noBuild: "updating" | "missing"; heal?: () => void };

/** Stops the healing of a build. */
export type StopHealing = () => void;

/** Schedules work to run later. */
export type Scheduler = (work: () => void) => unknown;
