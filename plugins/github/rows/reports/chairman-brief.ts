import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows.ts";

/**
 * Put `label` on pull request `number` of `repo` and post `body` as its comment: the label and the brief the chairman reads.
 * The two writes are GitHub's, so they live in the GitHub plugin: a file outside the plugin may not gain a `gh` call.
 * @param request the pull request, the label and the brief to write, and the runner
 * @param request.repo the repository as `owner/name`
 * @param request.number the pull request's number
 * @param request.label the label to put on the pull request
 * @param request.body the comment to post
 * @param request.run the `gh` runner the writes go through
 */
export function briefChairmanOnPull({ repo, number, label, body, run }: { repo: string; number: number; label: string; body: string; run: RowsRun }): void {
  run(["pr", "edit", String(number), "--repo", repo, "--add-label", label]);
  run(["pr", "comment", String(number), "--repo", repo, "--body", body]);
}
