import type { AnsweringRun } from "../../../../src/plugins/contracts/code-host-rows-facts.types.ts";

/** The arguments of one probe of a REST path: the path, the tag it is conditional on, and the runner. */
export type ProbeArguments = { path: string; etag: string | undefined; run: AnsweringRun };

/** The body of an Actions answer, which lists its items under `workflow_runs`. */
export type WorkflowRunsBody = { workflow_runs?: unknown };

/** An item of a listing that may carry the time it was last updated. */
export type UpdatedAtItem = { updated_at?: unknown };
