import type { BranchCensusReading } from "../queue-table/branch-prefix-census.types.ts";
import type { ApiBudget } from "../queue-table/api-budget-reading.types.ts";
import type { GitTextRunner } from "./index.types.ts";
import type { HostState } from "../queue-table/host-reading.types.ts";

/** The merge-queue entry of a PR, as the queue reads it: its state, and its position when it is queued. */
export type PrQueueEntry = { state?: string; position?: number; };

/** The facts of one open PR the row is built from, read before any count is made. */
export type PrFacts = {
  number: number; headRefName: string; headRefOid: string;
  armed: boolean | null; queue?: PrQueueEntry | null; holders?: string[];
  updatedAt: string; redChecks: string[] | null; draft?: boolean | null;
};

/** The arm state of an open PR: whether auto-merge is armed (null when it cannot be read), and its queue entry. */
export type ArmedState = { armed: boolean | null; queue: PrQueueEntry | null; };

/** A pull request from the REST list, as far as the arm state reads it: its number, and its auto-merge request if any. */
export type RestPullNumber = { number: number; auto_merge?: unknown; };

/** The state of main's latest workflow run: its sha, its run id, its conclusion and its status. */
export type TrunkState = { sha: string; runId: string; conclusion: string; status: string; };

/** A workflow run as the trunk read finds it: only the sha it ran on is needed to match it. */
export type WorkflowRunHead = { headSha: string; };

/** A label of a PR, by name. */
export type NamedLabel = { name?: string; };

/** A commit on main's first-parent chain: its sha, its merge date, and the PR its subject names (null when none). */
export type MainMergeCommit = { sha: string; pr: number | null; date: string | null; };

/** The inputs that default the table's readings, and the readings the table is drawn from. */
export type TableReadings = {
  trunk: any; prs: any[] | null; merged: any[] | null; now: Date; fetched?: boolean;
  required?: string[] | null; host?: HostState | null;
  branchCensus?: BranchCensusReading | null;
  budget?: ApiBudget | null; spent?: number;
};

/** Reads the log of the last `limit` commits on main, as text. */
export type GitLogRunner = (limit: number) => string;

/** The options of reading the remote's branches: the git runner, which may throw. */
export type BranchCensusOptions = { run?: GitTextRunner; };

/** The options of reading the log of main: the log reader, `defaultGitLog` by default. */
export type MainLogOptions = { run?: GitLogRunner; };
