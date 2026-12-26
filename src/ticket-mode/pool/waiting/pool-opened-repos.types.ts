import type { OpenedPull } from "../../pull-reading/opened-record.types.ts";
import type { PoolContext } from "../pool-context.ts";

/** A pull request of a run's record that the board does not watch, with the reason it gives. */
export type RefusedOpenedPull = Readonly<{ pull: OpenedPull; why: string }>;

/** The pull requests of a record split by whether the board watches them, and why not for the others. */
export type OpenedSplit = Readonly<{ kept: readonly OpenedPull[]; refused: readonly RefusedOpenedPull[] }>;

/** The clones of this host, as the settings name them. */
export type OpenedClones = PoolContext["settings"]["clones"];

/** The clone key of a repository (`owner/name`) on this host, or undefined when it is none. */
export type CloneMapper = (repository: string) => string | undefined;
