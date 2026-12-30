/** A workflow's runs and when it was registered. */

import type { ListedRun } from "../../../../src/plugins/contracts/code-host-rows/answer-shapes.types.ts";
import type { WorkflowCreatedAtArguments, WorkflowRunListArguments } from "../board-rows.types.ts";

/**
 * The newest `limit` runs of a workflow with the JSON fields `fields` names. THROWS when the read is refused or is not JSON.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.workflow the workflow's file name
 * @param input.fields the JSON fields to ask for, comma-separated
 * @param input.limit how many runs to list at most
 * @param input.run the runner that asks gh for the answer
 */
export function workflowRunListOf({ repo, workflow, fields, limit, run }: WorkflowRunListArguments): ListedRun[] {
  return JSON.parse(run(["run", "list", "--repo", repo, "--workflow", workflow, "--json", fields, "--limit", String(limit)]));
}

/**
 * When a workflow was first registered, or `null` when GitHub gave none. THROWS when the read is refused or is not JSON.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.workflow the workflow's file name
 * @param input.run the runner that asks gh for the answer
 */
export function workflowCreatedAtOf({ repo, workflow, run }: WorkflowCreatedAtArguments): string | null {
  return JSON.parse(run(["api", `repos/${repo}/actions/workflows/${workflow}`])).created_at ?? null;
}
