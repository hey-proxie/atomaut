// @ts-check
/** The types of `unit-home-references.ts` and its test: what a pass over the units works with, and what one update reports. */
import type { ServiceDeps as ServiceDependencies, WarnLine } from "./index.types.ts";

/** The machine a pass runs on: its platform, and the person's home folder. */
export type Machine = Pick<ServiceDependencies, "platform" | "home">;

/** What a pass over the units works with: the person's home, the stamp its copies are named by, and where a file it could not re-point is said. */
export type Pass = Readonly<{ home: string; stamp: string; warn: WarnLine }>;

/** What one update reports: the lines it printed, and how many `systemctl --user daemon-reload` calls it made. */
export type UpdateOutcome = Readonly<{ lines: string[]; reloads: number }>;
