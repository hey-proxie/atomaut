import type { FirstError } from "../lib/text/first-error-line.types.ts";
import type { RunCommand } from "./index.types.ts";

/**
 * `published` is set only on a `workflow_dispatch` that concluded success: whether its `release / publish` job did too (see {@link isVerdict}). Absent on every other run.
 */
export type ReleaseRun = { id: number, event: string, status: string, conclusion: string | null, sha: string, createdAt: string, updatedAt: string, url: string, published?: boolean };

/** One job of a failed release run: its id when it was read, its name, and the steps that failed. */
export type FailedJob = { id?: number, name: string, steps: string[] };

/**
 * `jobs` and `pending` are read only when the newest verdict is a failure; `null` is a read that was refused
 */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- GitHub's job and changeset reads: `null` is a refused gh read (readReleaseRuns' `jobs: Array.isArray(jobs) ? jobs : null`), and the key is left out while the newest verdict is not a failure (readReleaseRuns' `return { runs }`)
export type ReleaseRuns = { runs: ReleaseRun[], jobs?: FailedJob[] | null, pending?: string[] | null };

/** One repository's release read: its runs (`null` is a refused list) and, while the newest verdict is a failure, the failed job's first error line. */
export type ReleaseFailureRead = { repo: string, runs: ReleaseRuns | null, firstError?: FirstError };

/** The runs the tick already read, by repository, so a repository's runs are not asked for twice: `null` for a refused list. */
export type KnownReleaseRuns = { known?: Record<string, ReleaseRuns | null | undefined> };

/** The input of the job read: the `gh` runner, the repository, the run's id, and which fields `jq` keeps (`named` for each job's name and conclusion, `failed` for the failing jobs and their steps). */
/** A read that answers JSON, or throws when it is refused. */
export type JsonRead = () => unknown;

/** A repository's failure streak: its failed runs, newest first, and whether a success closed it. */
export type FailureStreak = { failures: ReleaseRun[]; ended: boolean };

export type ReleaseJobsInput = { run: RunCommand; repo: string; id: number; shape: "named" | "failed"; };
