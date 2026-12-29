import type { WorkflowRun } from "../../contracts/code-host-rows/answer-shapes.types.ts";

/** A completed, green run of a workflow with the id `id`, as GitHub's runs listing carries it, with `over` laid over it. */
export const workflowRun = (id: number, over: Partial<WorkflowRun> = {}): WorkflowRun =>
  ({ id, status: "completed", conclusion: "success", head_sha: `sha-${id}`, created_at: "2026-10-01T00:00:00Z", html_url: `https://github.com/o/r/actions/runs/${id}`, ...over });
