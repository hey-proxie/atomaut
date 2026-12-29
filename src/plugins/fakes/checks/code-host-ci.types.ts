import type { BranchCiRun, WorkflowRunBrief } from "../../contracts/code-host.ts";
import type { WorkflowStanding } from "../../contracts/code-host/ci.types.ts";
import type { WorkflowRun } from "../../contracts/code-host-rows/answer-shapes.types.ts";
import type { CiJob } from "../../contracts/code-host-rows/record-shapes.types.ts";
import type { FakeRowsWorld } from "../code-host-rows.ts";

/**
 * The CI facts of the world. Its shapes are the contract's (`CiJob`), not GitHub's JSON.
 */
export type FakeCi = {
  /** The check runs of a head commit, and how many exist (`total`, more than `checks.length` when a page was not read). */
  checks: Map<string, Error | { checks: CiJob[]; total?: number }>;
  /** The runs of a workflow on `main`, by `<workflow>|<event filter>` (`ci.yml|event=push`), newest first. */
  runs: Map<string, WorkflowRun[] | Error>;
  /** The jobs of a workflow run, and its failed log, by run id. */
  jobs: Map<string, CiJob[] | Error>;
  logs: Map<string, string | Error>;
  /** The state of a row (`OPEN` or `CLOSED`) by `<owner/name>#<number>`: a row neither here nor in the world does not exist. */
  rowStates: Map<string, string | Error>;
};

/**
 * What the fake holds of the workflow runs on a branch (contract 1.22), and what a test sets: the runs of a branch by `<owner/name>@<branch>`, newest first. A branch the fake was given none for cannot be asked about, and is null. `asked` lists each read,
 * with the runs it was told were settled (`[id, attempt]`), in order.
 */
export type FakeBranchCi = { runs: Map<string, readonly BranchCiRun[]>; asked: { repository: string; branch: string; settled: [number, number][] }[] };

/**
 * What the fake holds of a repository's newest workflow runs (contract 4.7), and what a test sets: the runs of a repository by `owner/name`, newest first. A repository the fake was given none for cannot be asked about, and is null. `asked` lists each read, with
 * the number of runs asked for and the event when one was named, in order.
 */
export type FakeWorkflowRuns = { runs: Map<string, readonly WorkflowRunBrief[]>; asked: { repository: string; limit: number; event?: string }[] };

/**
 * What the fake holds of how workflows stand on default branches (contract 4.16), and what a test sets: by repository (`owner/name`), then by workflow file, null for one that cannot be asked about. A workflow it was not given, of a repository it
 * holds, is `none`; any other repository cannot be asked about, and is null.
 */
export type FakeWorkflowStandings = { standings: Map<string, Map<string, WorkflowStanding | null>> };

/** The check runs of one commit: the jobs it ran and how many there were. */
export type CheckRunsAnswer = { checks: CiJob[]; total: number };

/** The state a workflow standing is read from: the world, and the fake CI of the host. */
export type StateOfScope = { world: FakeRowsWorld; ci: FakeCi };

/** Whether a repository holds a thing, as the workflow standing asks it. */
export type RepositoryHold = (repository: string) => boolean;
