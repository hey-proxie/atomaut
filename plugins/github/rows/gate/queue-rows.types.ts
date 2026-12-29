import type { CodeHostRows } from "../../../../src/plugins/contracts/code-host-rows.types.ts";
import type { WorkflowRun } from "../../../../src/plugins/contracts/code-host-rows/answer-shapes.types.ts";
import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { OpenPullRow, RowsQueue } from "../../../../src/plugins/contracts/code-host-rows-queue.types.ts";

/** The operations of this section. */
export type QueueRows = Pick<CodeHostRows, keyof RowsQueue>;

/** The operations of the workflow and check-run reads of this section. */
export type WorkflowAndCheckRows = Pick<QueueRows, "mainShaOf" | "checkRunTotalOf" | "dispatchWorkflow" | "checkoutWorkflowRunsOf" | "openMainPullRollupsOf" | "workflowRunsOnMain" | "trunkRunsOf" | "annotationsOfCheckRun">;

/** The arguments of a read of one repository, with the runner that asks. */
export type RepositoryRunArguments = { repo: string; run: RowsRun };

/** The arguments of a read of one commit of one repository, with the runner that asks. */
export type RepositoryShaRunArguments = { repo: string; sha: string; run: RowsRun };

/** A name carried by a label or a check run, as the API lists it. */
export type NamedItem = { name: string };

/** The arguments of a read of the annotations of one check run. */
export type CheckRunAnnotationsArguments = { repo: string; checkRunId: number | string; run: RowsRun };

/** The arguments of a read of a workflow's runs on the main branch, optionally filtered by event. */
export type TrunkRunsArguments = { repo: string; workflow: string; eventFilter: string | null; run: RowsRun };

/** The arguments of a read of the newest runs of a workflow on the main branch. */
export type WorkflowRunsOnMainArguments = { repo: string; workflow: string; perPage: number; run: RowsRun };

/** The arguments of a read of the newest runs of a workflow in the checkout. */
export type CheckoutWorkflowRunsArguments = { workflow: string; limit: number; run: RowsRun };

/** The arguments of a `gh workflow run` dispatch of a workflow in one repository. */
export type DispatchWorkflowArguments = { repo: string; workflow: string; run: RowsRun };

/** The `stderr` a refused `gh` call carries, read off the error it threw. */
export type StderrError = { stderr?: string };

/** An open pull request as REST's listing gives it, as far as a row of it is made. */
export type RestOpenPull = { number: number; head?: { ref?: string; sha?: string }; updated_at: string; labels?: { name?: string }[] } & Partial<{ draft: boolean | null; auto_merge: OpenPullRow["auto_merge"] }>;

/** A pull request a commit came from, as REST names it. */
export type RestOriginPull = { number: number; title?: string; labels?: NamedItem[] };

/** The answer of a workflow's runs listing. */
export type RunsBody = { workflow_runs?: WorkflowRun[] };
