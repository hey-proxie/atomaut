import type { RowsRun as Run } from "../../../../src/plugins/contracts/code-host-rows.ts";

/**
 * The GitHub plugin is the one place `gh-call-ratchet.test.ts` lets a call shape be.
 * A refused `run` throws: the caller decides what the throw means, and a row it could not close is reported as NOT CLOSED, never as closed.
 * @param options the close's arguments
 * @param options.row the issue's number in the repository
 * @param options.repo the repository as `owner/name`
 * @param options.comment the body the close leaves on the row
 * @param options.run runs `gh` with an argument list and throws when it is refused
 */
export function closeRowWithComment({ row, repo, comment, run }: { row: number; repo: string; comment: string; run: Run }): void {
  run(["issue", "close", String(row), "--repo", repo, "--comment", comment]);
}
