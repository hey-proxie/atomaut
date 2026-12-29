import type { DependencyPull } from "../../plugins/contracts/code-host/pull-reads.types.ts";
import type { MajorUpdate } from "./classify.types.ts";
import type { DependencySweepDependencies, SweepContext } from "./context.types.ts";
import type { DependencyState } from "./filed.types.ts";

/** One run of the dependency sweep: it resolves once the run has said and done what it does. */
export type DependencySweep = () => Promise<void>;

/** Lets the next sweep run: called when the run that is going ends. */
export type SweepRelease = () => void;

/** The code host of a sweep that can list its dependency pull requests. */
export type ListingHost = Required<DependencySweepDependencies["codeHost"]>;

/** What a sweep's context is made from: the dependencies, the memory it keeps between sweeps, and the state it read. */
export type ContextInit = Readonly<{ deps: DependencySweepDependencies; memory: SweepContext["memory"]; state: DependencyState }>;

/** The state of a sweep, and the function that writes it back. */
export type StateAndCommit = Readonly<{ state: DependencyState; commit: () => void }>;

/** The open pull requests of one repository that a sweep reads, with the repository and the sweep's own login. */
export type RepositoryPulls = Readonly<{ repository: string; pulls: readonly DependencyPull[]; self: string }>;

/** A major update that is asked for by hand: the repository and the pull request, with the update it classifies as a major. */
export type MajorPull = Readonly<{ repository: string; pull: DependencyPull; update: MajorUpdate }>;

/** One repository whose dependency pull requests are listed: the host that lists them, and the login the board reads as. */
export type ListedRepository = Readonly<{ repository: string; codeHost: ListingHost; self: string }>;
