import type { AimedRun, RowsRun } from "../../../../src/plugins/contracts/code-host-rows.ts";

/**
 * Posts `body` as a comment on row `number` of the repository the call is aimed at (`aim`, else the executor's own).
 * @param input the comment to post
 * @param input.number the row to comment on
 * @param input.body the comment's text
 * @param input.aim the repository the gate's executor aims the call at (`GH_REPO`), or none for the executor's own
 * @param input.run the runner the gate hands over
 */
export function commentOnRow({ number, body, aim, run }: { number: number | string; body: string; aim?: string; run: AimedRun }): void {
  run(["issue", "comment", String(number), "--body", body], aim);
}

/**
 * The bodies of the comments already on row `number`; an answer that carries no comment list is a row with none. THROWS when the read is refused or is not JSON.
 * @param input the row to read
 * @param input.number the row's number
 * @param input.run the runner the gate hands over
 */
export function commentBodiesOfRow({ number, run }: { number: number | string; run: RowsRun }): string[] {
  const { comments } = JSON.parse(run(["issue", "view", String(number), "--json", "comments"]));
  return Array.isArray(comments) ? comments.map((comment) => String(comment?.body ?? "")) : [];
}

/**
 * Puts `label` on row `number`.
 * @param input the row and the label
 * @param input.number the row's number
 * @param input.label the label to put on
 * @param input.run the runner the gate hands over
 */
export function addLabelToRow({ number, label, run }: { number: number | string; label: string; run: RowsRun }): void {
  run(["issue", "edit", String(number), "--add-label", label]);
}

/**
 * Takes `label` off row `number`.
 * @param input the row and the label
 * @param input.number the row's number
 * @param input.label the label to take off
 * @param input.run the runner the gate hands over
 */
export function removeLabelFromRow({ number, label, run }: { number: number | string; label: string; run: RowsRun }): void {
  run(["issue", "edit", String(number), "--remove-label", label]);
}

/**
 * Replaces the body of row `number`.
 * @param input the row and its new body
 * @param input.number the row's number
 * @param input.body the new body
 * @param input.run the runner the gate hands over
 */
export function setRowBody({ number, body, run }: { number: number | string; body: string; run: RowsRun }): void {
  run(["issue", "edit", String(number), "--body", body]);
}

/**
 * Creates the label `name`, or updates its description (`--force`, so a second tick's create is harmless).
 * @param input the label and its description
 * @param input.name the label's name
 * @param input.description the label's description
 * @param input.run the runner the gate hands over
 */
export function ensureLabel({ name, description, run }: { name: string; description: string; run: RowsRun }): void {
  run(["label", "create", name, "--force", "--description", description]);
}

/**
 * Files a row in the repository the call is aimed at with one label, and answers what `gh` printed (the new row's URL).
 * @param input the row to file
 * @param input.title the row's title
 * @param input.label the one label the row gets
 * @param input.body the row's body
 * @param input.run the runner the gate hands over
 */
export function fileLabelledRow({ title, label, body, run }: { title: string; label: string; body: string; run: RowsRun }): string {
  return run(["issue", "create", "--title", title, "--label", label, "--body", body]);
}

/**
 * Adds `label` to row `number` of `repo` through the labels endpoint, which is idempotent and creates a label that does not exist yet (`issue edit --add-label` refuses one).
 * @param input the row and the label
 * @param input.repo the repository the row is in
 * @param input.number the row's number
 * @param input.label the label to add
 * @param input.run the runner the gate hands over
 */
export function addLabelToRowByApi({ repo, number, label, run }: { repo: string; number: number; label: string; run: RowsRun }): void {
  run(["api", `repos/${repo}/issues/${number}/labels`, "-f", `labels[]=${label}`]);
}

/**
 * Marks pull request `number` ready for review. `repo` absent is the repository the call is aimed at.
 * @param input the pull request
 * @param input.number the pull request's number
 * @param input.repo the repository, or none for the one the call is aimed at
 * @param input.run the runner the gate hands over
 */
export function markPullReady({ number, repo, run }: { number: number | string; repo?: string; run: RowsRun }): void {
  run(["pr", "ready", String(number), ...(repo === undefined ? [] : ["--repo", repo])]);
}

/**
 * Adds the issue at `url` to project `projectNumber` of `owner`.
 * @param input the issue and the project
 * @param input.owner the project's owner
 * @param input.projectNumber the project's number
 * @param input.url the issue's address
 * @param input.run the runner the gate hands over
 */
export function addRowToProject({ owner, projectNumber, url, run }: { owner: string; projectNumber: number; url: string; run: RowsRun }): void {
  run(["project", "item-add", String(projectNumber), "--owner", owner, "--url", url]);
}

/**
 * Sets the Status of the project item for the issue at `url`. The item must already be on the project.
 * @param input the project item and its status
 * @param input.owner the project's owner
 * @param input.projectNumber the project's number
 * @param input.url the issue's address
 * @param input.status the status to set
 * @param input.run the runner the gate hands over
 */
export function setProjectStatus({ owner, projectNumber, url, status, run }: { owner: string; projectNumber: number; url: string; status: string; run: RowsRun }): void {
  run(["project", "item-edit", String(projectNumber), "--owner", owner, "--url", url, "--field", "Status", "--value", status]);
}
