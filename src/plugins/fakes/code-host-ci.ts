// @ts-check
import type { BranchCiRun, WorkflowRunBrief } from "../contracts/code-host.ts";
import type { CodeHost, WorkflowStanding } from "../contracts/code-host.types.ts";
import type { CiJob } from "../contracts/code-host-rows.ts";
import type { CodeHostRows } from "../contracts/code-host-rows.ts";
import type { FakeRowsWorld } from "./code-host-rows.ts";

/**
 * The CI facts of the world. Its shapes are the contract's (`CiJob`), not GitHub's JSON.
 */
export type FakeCi = {
  /** The check runs of a head commit, and how many exist (`total`, more than `checks.length` when a page was not read). */
  checks: Map<string, { checks: CiJob[]; total?: number } | Error>;
  /** The runs of a workflow on `main`, by `<workflow>|<event filter>` (`ci.yml|event=push`), newest first. */
  runs: Map<string, any[] | Error>;
  /** The jobs of a workflow run, and its failed log, by run id. */
  jobs: Map<string, CiJob[] | Error>;
  logs: Map<string, string | Error>;
  /** The state of a row (`OPEN` or `CLOSED`) by `<owner/name>#<number>`: a row neither here nor in the world does not exist. */
  rowStates: Map<string, string | Error>;
};

export const emptyCi = (): FakeCi => ({ checks: new Map(), runs: new Map(), jobs: new Map(), logs: new Map(), rowStates: new Map() });

/**
 * Returns the seeded answer, or throws the error it holds: a seeded `Error` is a refused read of just that one thing.
 * @param found the seeded answer, or the error a read of it is refused with
 */
const answer = <T>(found: T | Error): T => {
  if (Error.isError(found)) throw found;
  return found;
};

const headOfPull = (world: FakeRowsWorld, number: string | number): string => {
  const pull = world.pulls.get(Number(number));
  if (pull === undefined) throw new Error(`the fake holds no pull request #${number}`);
  return pull.headRefOid ?? `head-${pull.number}`;
};

const checkRunsOf = (ci: FakeCi, head: string): { checks: CiJob[]; total: number } => {
  const found = ci.checks.get(head);
  if (found === undefined) return { checks: [], total: 0 };
  const { checks, total } = answer(found);
  return { checks: [...checks], total: total ?? checks.length };
};

const jobsOf = (ci: FakeCi, runId: string | number): CiJob[] => {
  const found = ci.jobs.get(String(runId));
  if (found === undefined) throw new Error(`the API returned no job list for run ${runId}`);
  return [...answer(found)];
};

const stateOf = ({ world, ci }: { world: FakeRowsWorld; ci: FakeCi }, repository: string, number: string | number): string => {
  const key = `${repository}#${number}`;
  const found = ci.rowStates.get(key);
  if (found !== undefined) return String(answer(found)).toUpperCase();
  const row = repository === world.repo ? world.rows.get(Number(number)) : world.foreignRows.get(key);
  if (row === undefined) throw new Error(`GraphQL: Could not resolve to an issue or pull request with the number of ${number}. (repository.issue)`);
  return row.state;
};

/**
 * The reads of CI and of a row's state, over the world. An absent run, log or check list answers empty, and an absent job list or row throws, as GitHub's own "not found" does.
 * @param world the world whose CI facts and rows are read
 */
export function ciOperations(world: FakeRowsWorld): Pick<CodeHostRows, "headOfChange" | "checkRunsOfHead" | "workflowRunsOf" | "jobsOfRun" | "failedLogOfRun" | "stateOfRow"> {
  const { ci } = world;
  return {
    headOfChange: (_repository, number) => headOfPull(world, number),
    checkRunsOfHead: (_repository, head) => checkRunsOf(ci, head),
    workflowRunsOf: (_repository, { workflow, eventFilter }) => [...answer(ci.runs.get(`${workflow}|${eventFilter}`) ?? [])],
    jobsOfRun: (_repository, runId) => jobsOf(ci, runId),
    failedLogOfRun: (_repository, runId) => answer(ci.logs.get(String(runId)) ?? ""),
    stateOfRow: (repository, number) => stateOf({ world, ci }, repository, number),
  };
}

/**
 * What the fake holds of the workflow runs on a branch (contract 1.22), and what a test sets: the runs of a branch by `<owner/name>@<branch>`, newest first. A branch the fake was given none for cannot be asked about, and is null. `asked` lists each read,
 * with the runs it was told were settled (`[id, attempt]`), in order.
 */
export type FakeBranchCi = { runs: Map<string, readonly BranchCiRun[]>; asked: { repository: string; branch: string; settled: [number, number][] }[] };

/**
 * The key a branch's runs are seeded under.
 * @param repository the repository, as `owner/name`
 * @param branch the branch the runs are of
 */
export const branchCiKey = (repository: string, branch: string): string => `${repository}@${branch}`;

/** Whether the caller's `settled` runs hold `run`'s jobs at its listed attempt (1 when it lists none) or a later one. */
const isHeld = (settled: ReadonlyMap<number, number>, run: BranchCiRun): boolean => {
  const held = settled.get(run.id);
  return held !== undefined && (run.attempt ?? 1) <= held;
};

/**
 * The read of a branch's workflow runs over what a test seeded: a run the caller holds as settled at an attempt no newer than the one listed comes back with no jobs, as the contract says.
 * @param state what the test seeded and what each read asked
 * @param calls the list each read is recorded in
 */
export function branchCiOf(state: FakeBranchCi, calls: string[]): Pick<CodeHost, "readBranchCi"> {
  return {
    async readBranchCi(repository, branch, settled) {
      calls.push(`readBranchCi ${repository} ${branch}`);
      state.asked.push({ repository, branch, settled: [...settled] });
      const runs = state.runs.get(branchCiKey(repository, branch));
      return runs === undefined ? null : runs.map((run) => (isHeld(settled, run) ? { ...run, jobs: [] } : run));
    },
  };
}

/**
 * What the fake holds of a repository's newest workflow runs (contract 4.7), and what a test sets: the runs of a repository by `owner/name`, newest first. A repository the fake was given none for cannot be asked about, and is null. `asked` lists each read, with
 * the number of runs asked for and the event when one was named, in order.
 */
export type FakeWorkflowRuns = { runs: Map<string, readonly WorkflowRunBrief[]>; asked: { repository: string; limit: number; event?: string }[] };

/** The read of a repository's newest workflow runs over what a test seeded in `state`, each read recorded in `calls`: at most `limit` of them, newest first, only those of `event` when one is named. */
export function workflowRunsOf(state: FakeWorkflowRuns, calls: string[]): Pick<CodeHost, "recentWorkflowRuns"> {
  return {
    async recentWorkflowRuns(repository, limit, event) {
      calls.push(`recentWorkflowRuns ${repository}`);
      state.asked.push({ repository, limit, ...(event === undefined ? {} : { event }) });
      return state.runs.get(repository)?.filter((run) => event === undefined || run.event === event).slice(0, limit) ?? null;
    },
  };
}

/**
 * What the fake holds of how workflows stand on default branches (contract 4.16), and what a test sets: by repository (`owner/name`), then by workflow file, null for one that cannot be asked about. A workflow it was not given, of a repository it
 * holds, is `none`; any other repository cannot be asked about, and is null.
 */
export type FakeWorkflowStandings = { standings: Map<string, Map<string, WorkflowStanding | null>> };

/** The read of a workflow's standing over what a test seeded in `state`, each read recorded in `calls`; `holds` says whether the fake holds a repository it was seeded no standing for. */
export function workflowStandingsOf(state: FakeWorkflowStandings, holds: (repository: string) => boolean, calls: string[]): Pick<CodeHost, "readWorkflowStanding"> {
  return {
    async readWorkflowStanding(repository, workflow) {
      calls.push(`readWorkflowStanding ${repository} ${workflow}`);
      const seeded = state.standings.get(repository)?.get(workflow);
      if (seeded !== undefined) return seeded;
      return state.standings.has(repository) || holds(repository) ? { kind: "none" } : null;
    },
  };
}
