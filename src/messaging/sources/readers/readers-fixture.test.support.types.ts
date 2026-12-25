import type { Github } from "../readers.types.ts";

/** The answers a healthy host gives, and the ones a test replaces: the merge, the trunk runs, the waiting rows and the CI runs. */
export type HealthyAnswers = Partial<{ merged: string | null; trunk: unknown; waiting: unknown; ci: unknown; }>;

/** The options of `readersFor`: what the readers are built from. */
export type ReadersForOptions = {
  github: Github; stateDir?: string; unitText?: string | Error; fleetStatePath?: string; fleetDriftPath?: string; completedAt?: number | null;
};

/** The fleet state file and the fleet drift mirror file. */
export type FleetFilePaths = { fleetStatePath: string; fleetDriftPath: string; };

/** Hands out 1, 2, 3 and so on, one per call. */
export type NextNumber = () => number;
