import { isIssueOnBoard } from "./project-membership.ts";

import type { RowsRun as Run, RowsTracker } from "../../../../src/plugins/contracts/code-host-rows.ts";

/**
 * Boards a filed row: adds the card only when the issue is NOT on the board at all (a second item-add is refused or duplicates it), sets its Status, then adds its labels.
 * `isIssueOnBoard` is the read that tells "absent" from "on it with no Status", so a retry after a partial board does not add the card twice.
 * A refused `run` throws, and the caller decides whether a refused board is a logged miss or a refusal.
 * @param row the row the gate files
 * @param row.repo the repository the issue is in
 * @param row.number the issue's number
 * @param row.owner the owner of the board
 * @param row.projectNumber the number of the board
 * @param row.status the Status the card is set to
 * @param row.labels the labels added last
 * @param row.run the executor each `gh` call goes through
 * @param tracker the tracker the board read is made with
 */
export function boardFiledRow({ repo, number, owner, projectNumber, status, labels, run }: {
  repo: string; number: number; owner: string; projectNumber: number; status: string; labels: string[]; run: Run;
}, tracker: RowsTracker): void {
  const url = `https://github.com/${repo}/issues/${number}`;
  if (!isIssueOnBoard(number, { read: run, tracker })) run(["project", "item-add", String(projectNumber), "--owner", owner, "--url", url]);
  run(["project", "item-edit", String(projectNumber), "--owner", owner, "--url", url, "--field", "Status", "--value", status]);
  run(["issue", "edit", String(number), "--repo", repo, ...labels.flatMap((label) => ["--add-label", label])]);
}
