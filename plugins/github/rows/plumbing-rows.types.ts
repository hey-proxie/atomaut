import type { CodeHostRows } from "../../../src/plugins/contracts/code-host-rows.types.ts";
import type { WorkflowRun } from "../../../src/plugins/contracts/code-host-rows/answer-shapes.types.ts";
import type { RowsRun } from "../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { RowsPlumbing } from "../../../src/plugins/contracts/code-host-rows-plumbing.types.ts";

/** The operations of the plumbing section of the code host's rows. */
export type PlumbingRows = Pick<CodeHostRows, keyof RowsPlumbing>;

/** Picks the caller's `run` when it gives one, else the code host's own runner of `gh`. */
export type OwnRunPicker = (run: RowsRun | undefined) => RowsRun;

/** The arguments of a read of one CI run's log. */
export type CiRunLogArguments = { repo: string; id: number; run: RowsRun };

/** The arguments of a read of a release, by its tag. */
export type ReleaseTagArguments = { repo: string; tag: string; run: RowsRun };

/** A CI run as the fixture gives it: its id, commit, branch, the event that started it, its status and conclusion, and when it was created. */
export type WorkflowRunFixture = { id: number; head_sha: string; head_branch: string; event: string; status: string; conclusion: string; created_at: string };

/** The fields of a CI run fixture that a test sets: when it was created, and its branch (`main` when left out). */
export type RunFixtureOptions = { created_at: string; head_branch?: string };

/** A listing of completed workflow runs, each with the event that started it. */
export type CompletedRunsBody = { workflow_runs?: (WorkflowRun & { event: string })[] };
