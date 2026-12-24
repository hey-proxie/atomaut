import type { RowsRun as Run } from "../../../../src/plugins/contracts/code-host-rows.ts";

/**
 * The comment an org report leaves on a standing issue.
 * The call shape lives in the GitHub plugin, the one place the gh-call ratchet test allows it. A refused `run` throws, and a finding that could not be posted is reported as NOT POSTED, never as posted.
 * @param row the comment to post on one issue
 * @param row.repo the repository, as `owner/name`
 * @param row.issue the number of the issue in it
 * @param row.body the text of the comment
 * @param row.run the executor that runs `gh`, as the caller hands it in
 */
export function commentOnIssue({ repo, issue, body, run }: { repo: string; issue: number | string; body: string; run: Run }): void {
  run(["issue", "comment", String(issue), "--repo", repo, "--body", body]);
}
