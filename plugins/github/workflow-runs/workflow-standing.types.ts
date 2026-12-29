import type { WorkflowStanding } from "../../../src/plugins/contracts/code-host/ci.types.ts";

/** One run of the workflow as far as its standing is read from it. */
export type Run = Readonly<{ id: number; html_url: string; event: string; conclusion: unknown; created_at: string; run_attempt?: unknown }>;

/** The workflow, by its file name, of a repository (`owner/name`), on the branch its standing is read on. */
export type WorkflowOnBranch = Readonly<{ repository: string; workflow: string; branch: string }>;

/** The standing of a workflow that failed. */
export type FailedStanding = Extract<WorkflowStanding, { kind: "failed" }>;

/** The failed jobs of a failed standing. */
export type FailedJobs = FailedStanding["jobs"];

/** Reads the failed jobs of a run. */
export type FailedJobsOf = (run: Run) => Promise<FailedJobs>;
