import type { ClosedIncidentRead, RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { IncidentClosing, IncidentItem } from "./release-incidents.types.ts";

/**
 * THE LOG OF ONE JOB of `repo`'s Actions, as text. THROWS when the read is refused: the caller says why no line is quoted.
 * `--allow-escape-sequences`: a job's log carries the runner's colour codes and `gh api` refuses to print a response with any.
 * @param repository the tracker the job belongs to
 * @param jobId the job's id
 * @param run the runner the command goes through
 */
export function jobLogOf(repository: string, jobId: number, run: RowsRun): string {
  return run(["api", "--allow-escape-sequences", `repos/${repository}/actions/jobs/${jobId}/logs`]);
}

/**
 * THE CLOSED INCIDENT ISSUES OF `repo` (the newest 100), pull requests dropped, or `null` for "could not ask": a refused `run` and an answer that does not parse.
 * `null` is never "none": a caller that read it as an empty list would file again what a person closed. A null is "cannot say", which the caller says and files nothing for.
 * @param repository the repository, as `owner/name`
 * @param run the executor that runs `gh`, as the caller hands it in
 */
export function closedIncidentsOf(repository: string, run: RowsRun): ClosedIncidentRead[] | null {
  try {
    const issues: ClosedIncidentRead[] = JSON.parse(run(["api", "--method", "GET", `repos/${repository}/issues`, "-f", "state=closed", "-f", "labels=incident", "-f", "per_page=100",
      "--jq", "[.[] | select(.pull_request | not) | {number, body}]"]));
    return Array.isArray(issues) ? issues : null;
  } catch (error) {
    void error;
    return null;
  }
}

/**
 * FILE an incident item in `tracker`, labelled `incident`. THROWS when the write is refused.
 * @param tracker the tracker the item is filed in
 * @param item the item to file
 * @param item.title the item's title
 * @param item.body the item's body
 * @param run the runner the command goes through
 */
export function createIncident(tracker: string, { title, body }: IncidentItem, run: RowsRun): void {
  run(["issue", "create", "--repo", tracker, "--title", title, "--label", "incident", "--body", body]);
}

/**
 * COMMENT ON, then CLOSE, an incident item of `tracker`. THROWS when a write is refused.
 * The close is the REST one, not the CLI's, since the close-rows sweep reads every CLI close in a source file as a close of a merge row.
 * @param tracker the tracker the incident item is in
 * @param closing the item to close
 * @param closing.number the incident item's number
 * @param closing.comment the comment left before the close
 * @param run the runner the commands go through
 */
export function closeIncident(tracker: string, { number, comment }: IncidentClosing, run: RowsRun): void {

  run(["issue", "comment", String(number), "--repo", tracker, "--body", comment]);
  run(["api", "--method", "PATCH", `repos/${tracker}/issues/${number}`, "-f", "state=closed", "-f", "state_reason=completed"]);
}
