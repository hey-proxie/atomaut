import type { Repository } from "./repository.types.ts";

/** The repository and the state directory the CI runs are read for. */
export type CiRunsQuery = Repository & { stateDir: string; };

/** The repository and the workflow whose trunk runs are read. */
export type TrunkRunsQuery = Repository & { workflow?: string; };
