import type { OpenIncidentRead, RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/**
 * THE OPEN INCIDENT ISSUES OF `repo`, pull requests dropped, or `null` for "could not ask": a refused `run`, and an answer that does not parse.
 * `null` is never "no incident": a caller that reads a failed read as an empty list would call a stopped fleet clear.
 * This function spawns nothing: the spawn stays with whoever owns the runner.
 * @param repository the repository, as `owner/name`
 * @param run the executor that runs `gh`, as the caller hands it in
 */
export function openIncidentsOf(repository: string, run: RowsRun): OpenIncidentRead[] | null {
  try {
    const issues: OpenIncidentRead[] = JSON.parse(run(["api", "--method", "GET", `repos/${repository}/issues`
, "-f", "state=open", "-f", "labels=incident", "-f", "per_page=100",
      "--jq", "[.[] | select(.pull_request | not) | {number, title, createdAt: .created_at, body}]"]));
    return Array.isArray(issues) ? issues : null;
  } catch (error) {
    void error;
    return null;
  }
}
