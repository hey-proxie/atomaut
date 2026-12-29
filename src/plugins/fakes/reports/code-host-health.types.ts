import type { CodeHostRows } from "../../contracts/code-host-rows.types.ts";
import type { FakeRow, FakeRowPull, FakeRowsWorld } from "../code-host-rows-world/index.types.ts";

/** A job of a release run as the health reading reads it: its conclusion, and the names of its steps that failed. */
export type FakeReleaseJob = { id: number; name: string; conclusion: string | null; failedSteps?: string[] };

/** A release run of `release.yml` on `main`, as the health reading reads it. */
export type FakeReleaseRun = { id: number; event: string; status: string; conclusion: string | null; sha: string; createdAt: string; updatedAt: string; url: string };

/** A pull request of a repository other than the world's own, as the retro's merged reads read it: a pull request, the time it was last updated (absent: when it merged, else when it was created) and the commit it merged at. `files` are the paths it changes. */
export type FakeForeignPull = FakeRowPull & { updatedAt?: string; mergeCommit?: string };

/** What the health, retro and DORA readings read beyond the world's own rows and pull requests. */
export type FakeHealth = {
  /** The pull requests of repositories other than the world's own, by `owner/name`. A repository with an entry here (even an empty one) is a repository the world HOLDS; the rows of another repository are `world.foreignRows` (`holdRepository`). */
  foreignPulls: Map<string, FakeForeignPull[]>;
  /** The repositories a team reaches, by `org/team`: each repository and the level the team holds on it (`admin`, `maintain`, `push`, `triage`, `pull`, `none`). */
  teamRepositories: Map<string, { repo: string; level: string }[]>;
  /** The release workflow's runs by repository, newest first; the jobs of a run by `repo#runId`; the files of `.changeset/` by repository. */
  releaseRuns: Map<string, FakeReleaseRun[]>;
  releaseJobs: Map<string, FakeReleaseJob[]>;
  changesets: Map<string, string[]>;
};

/** The operations the health reading makes over the world. */
export type HealthOperations = Pick<CodeHostRows, "teamRepositoriesTextOf" | "lastMergeTextOf" | "releaseRunsOf" | "releaseJobsOf" | "changesetNamesOf" | "openRowLabelsOf" | "openPullsNamingRowsOf">;

/** The rows and pull requests a test seeds for a repository the world holds. */
export type HeldRepositoryContents = { rows?: FakeRow[]; pulls?: FakeForeignPull[] };

/** A host whose list reads the retro wraps: its rows reads, and the world they read. */
export type HostWithRowReads = { rows?: CodeHostRows; rowsWorld: FakeRowsWorld };

/** A connection of nodes as a read answers it, when the nodes are not yet known to be a list. */
export type NodesConnection = { nodes?: unknown };

/** A connection of nodes, once the nodes are known to be a list. */
export type NodeList = { nodes: unknown[] };

/** A row or a pull request of another repository as a window of the fake holds it: the fields the window is ordered and filtered by, beside the rest of the node. */
export type FakeWindowNode = { number: number; state: string; createdAt: string; updatedAt: string; baseRefName?: string } & Partial<{ mergedAt: string | null }>;
