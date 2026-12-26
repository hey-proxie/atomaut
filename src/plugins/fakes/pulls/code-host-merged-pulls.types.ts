import type { MergedPull } from "../../contracts/code-host-merged-pulls.types.ts";

/** The merged pull requests a test seeds, by repository. */
export type FakeMergedPulls = Map<string, readonly MergedPull[]>;

/** The pull requests and repositories the fake holds, and where the calls to {@link mergedPullsOf} are recorded. */
export type FakeMergedPullsWorld = Readonly<{ pulls: ReadonlyMap<string, Readonly<{ repository: string }>>; repositories: ReadonlySet<string>; calls: string[] }>;
