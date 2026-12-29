import type { HostRepository } from "../../../plugins/contracts/code-host/repository-picking.types.ts";
import type { Held, PickerDependencies, Row } from "../onboard-repos.types.ts";
import type { Surroundings } from "../onboard-surroundings.types.ts";

/** The step 2 context with the held clones as repositories too. */
export type HeldPickerContext = Readonly<{ held: Held; dependencies: PickerDependencies; surroundings: Surroundings }>;

/** The host file's entries split into the ones it already holds and the ones still wanted. */
export type SplitRepositories = { rows: Row[]; wanted: HostRepository[] };

/** A repository with the path it is to be cloned to. */
export type PlannedClone = { repository: HostRepository; path: string };

/** The clone folder and the picker's dependencies, for offering the clones. */
export type CloneOfferContext = Readonly<{ folder: string; dependencies: PickerDependencies; surroundings: Surroundings }>;

/** The clones the person ticked, with the picker's dependencies, for running them. */
export type CloneResultContext = Readonly<{ ticked: readonly string[]; dependencies: PickerDependencies; surroundings: Surroundings }>;

/** Where a repository is to be cloned, and the row for what is already there at that path. */
export type PlacedRepository = { path: string; existing: Row | null };
