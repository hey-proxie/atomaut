import type { SelectedRow } from "../../../../src/plugins/contracts/code-host-rows/answer-shapes.types.ts";
import type { LabelledRead, RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { RecentRunsKind } from "../../../../src/plugins/contracts/code-host-rows-classes.types.ts";

/** A check run as GitHub lists it on a commit. */
export type CheckRun = { name?: string; conclusion: string | null; details_url: string | null };

/** The arguments of a read that names a pull request by its repository and number. */
export type PullArguments = { repo: string; number: number; run: RowsRun };

/** The arguments of a read of one job of a workflow run. */
export type JobArguments = { repo: string; jobId: string | number; run: RowsRun };

/** The arguments of the red check read of a pull request head. */
export type RedCheckOfArguments = { repo: string; number: number; head8: string; run: RowsRun };

/** The parts a red check read is made of, with the repository and runner that answer. */
export type RedCheckReadParts = { pull: PullAnswer | null; workflowRun: WorkflowRunAnswer; ids: RegExpExecArray; repo: string; run: RowsRun };

/** The arguments of a read of the newest workflow runs. */
export type RecentRunsArguments = { repo: string; kind: RecentRunsKind; limit: number; run: RowsRun };

/** The repository and job id of a job, read off a check's address. */
export type CheckUrlJob = { repo: string; jobId: string };

/** The arguments of a read of a pull request's changed files, one page at a time. */
export type ChangedFilesPageArguments = { repo: string; number: number; perPage: number; run: RowsRun };

/** One changed file as the code host lists it. */
export type ChangedFileEntry = { filename?: unknown };

/** The arguments of the filing of an incident row under its label. */
export type SharedFailureRowFiling = { label: string; description: string; title: string; body: string; run: RowsRun };

/** A reader of a label's rows, as the plugin's `readRowsByLabel` is. */
export type LabelledRowsReader = <Row = SelectedRow>(ask: LabelledRead) => Row[];

/** The arguments of a read of the incident rows of a label. */
export type SharedFailureRowsArguments = { label: string; state: "open" | "closed"; newest: number; run: RowsRun };

/** A label node as the connection lists it on a row. */
export type LabelNode = { name: string };

/** A pull request that closed an incident row, as the connection lists it. */
export type ClosingPullReference = { number: number; repository?: { nameWithOwner?: string } };

/** The options of the fixture repository whose red check is read: the log, the checks, the head and the attempt. */
export type RedRepositoryOptions = { log?: string; checks?: { name: string; conclusion: string; job: string; details?: string }[]; head?: string; attempt?: number };

/** One step of a job, as far as its conclusion is read. */
export type JobStep = { conclusion?: string };

/** A pull request as REST answers it, as far as these reads go. */
export type PullAnswer = { state?: string; head?: { sha?: string; ref?: string }; base?: { ref?: string } } & Partial<{ merged_at: string | null }>;

/** A workflow run as REST answers it, as far as the red check's read goes. */
export type WorkflowRunAnswer = { name?: string; run_attempt?: number };

/** A workflow run as REST's listing gives it, with what a recent run is read from. */
export type RunEntryAnswer = { name?: string; conclusion: string | null; head_branch?: string; updated_at?: string };

/** The check runs of a commit, as REST answers them. */
export type CheckRunsAnswer = { check_runs?: CheckRun[] };

/** A listing of workflow runs, as REST answers it. */
export type RunsAnswer = { workflow_runs?: RunEntryAnswer[] };

/** A job as REST answers it, as far as its steps. */
export type JobAnswer = { steps?: (JobStep & { name?: string })[] };

/** A comparison of two refs, as far as how far behind the head is. */
export type ComparisonAnswer = { behind_by?: number };

/** An incident row as its selection asks for it. */
export type SharedFailureSelection = SelectedRow & Partial<{ createdAt: string; closedAt: string | null }>;
