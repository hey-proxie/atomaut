import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows.ts";
import type { AutoMergeRead, HoldTargetRead } from "../../../../src/plugins/contracts/code-host-rows-pullwork.types.ts";

export function heldPullLabelsOf({ repo, number, run }: { repo: string; number: number; run: RowsRun }): string[] | null {
  return orNull(() => labelNamesOf(JSON.parse(run(["pr", "view", String(number), "--repo", repo, "--json", "labels"]))));
}

/** The label names of the pull request `pr`, or `null` when `pr` does not carry a list of them. */
function labelNamesOf(pr: { labels?: unknown }): string[] | null {
  if (!Array.isArray(pr.labels)) return null;
  const names = pr.labels.map((label: { name?: unknown }) => label?.name);
  return names.every((n: unknown) => typeof n === "string") ? (names as string[]) : null;
}

/** What `attempt` returns, or `null` when it throws. */
function orNull<T>(attempt: () => T): T | null {
  try {
    return attempt();
  } catch {
    return null;
  }
}

/**
 * Adds or removes the hold label on a pull request. `gh pr edit --add-label` refuses a label the repository does not have, so it is made with the description the hand-made ones carry and added once more; a second `not found` is a fault.
 * @param change the edit to make
 * @param change.repo the repository the pull request is in
 * @param change.number the pull request's number
 * @param change.label the label to add or remove
 * @param change.how whether the label is added or removed
 * @param change.createdWith the description for a label made when it is missing
 * @param change.run the injected runner that executes `gh`
 */
export function editHeldPullLabel({ repo, number, label, how, createdWith, run }: { repo: string; number: number; label: string; how: "add" | "remove"; createdWith?: string; run: RowsRun }): void {
  const edit = () => run(["pr", "edit", String(number), "--repo", repo, `--${how}-label`, label]);
  try {
    edit();
  } catch (error) {
    if (how !== "add" || createdWith === undefined || !isLabelNotFound(error, label)) throw error;
    createLabelThenRetry({ repo, label, description: createdWith, run, retry: edit });
  }
}

/** Makes `label` in `repo` with `description`, by `run`, and runs `retry`, whose own refusal is the caller's to see. */
function createLabelThenRetry({ repo, label, description, run, retry }: { repo: string; label: string; description: string; run: RowsRun; retry: () => void }): void {
  run(["label", "create", label, "--repo", repo, "--force", "--description", description]);
  retry();
}

/**
 * Whether `gh` said THIS label does not exist.
 * @param error what the failed run threw
 * @param label the label the edit asked for
 */
function isLabelNotFound(error: unknown, label: string): boolean {
  const stderr = (error as { stderr?: unknown })?.stderr;
  return typeof stderr === "string" && stderr.includes(`'${label}' not found`);
}

/**
 * Reads the auto-merge request together with `state`, because a null `autoMergeRequest` means "disarmed" or "merged" and the field alone cannot tell which.
 * @param pull the pull request to read
 * @param pull.repo the repository the pull request is in
 * @param pull.number the pull request's number
 * @param pull.run the injected runner that executes `gh`
 */
export function autoMergeOfHeldPull({ repo, number, run }: { repo: string; number: number; run: RowsRun }): AutoMergeRead | null {
  try {
    return JSON.parse(run(["pr", "view", String(number), "--repo", repo, "--json", "autoMergeRequest,state"]));
  } catch {
    return null;
  }
}

/**
 * `--repo <repo>` for a pull request of a repository other than the checkout's, else nothing (the calls of the first repository never carried it).
 * @param repo the repository the pull request is in, or none for the checkout's
 */
const aimedAt = (repo: string | undefined): string[] => (repo === undefined ? [] : ["--repo", repo]);

export const autoMergeRequestOfHeldPull = ({ number, repo, run }: { number: number; repo?: string; run: RowsRun }): AutoMergeRead =>
  JSON.parse(run(["pr", "view", String(number), ...aimedAt(repo), "--json", "autoMergeRequest"]));

export function armHeldPull({ number, repo, run }: { number: number; repo?: string; run: RowsRun }): void {
  run(["pr", "merge", "--auto", "--merge", String(number), ...aimedAt(repo)]);
}

export function disarmHeldPull({ number, repo, run }: { number: number; repo?: string; run: RowsRun }): void {
  run(["pr", "merge", "--disable-auto", String(number), ...aimedAt(repo)]);
}

export function holdTargetRowOf({ repo, number, run }: { repo: string; number: number; run: RowsRun }): HoldTargetRead | null {
  return orNull(() => holdTargetOf(JSON.parse(run(["issue", "view", String(number), "--repo", repo, "--json", "state,labels,closedByPullRequestsReferences,body,comments"]))));
}

/** The facts of a hold's target that the `row` carries, or `null` when it is neither open nor closed or lacks its labels or closing references. */
function holdTargetOf(row: any): HoldTargetRead | null {
  const state = String(row.state ?? "").toLowerCase();
  if (!["open", "closed"].includes(state) || !Array.isArray(row.labels) || !Array.isArray(row.closedByPullRequestsReferences)) return null;
  const openPullRequests = row.closedByPullRequestsReferences.map((ref: { number: number; repository?: { name?: string; owner?: { login?: string } } }) =>
    ({ number: ref.number, repo: `${ref.repository?.owner?.login}/${ref.repository?.name}` }));
  return { state: state as HoldTargetRead["state"], labels: row.labels.map((label: { name: string }) => label.name), openPullRequests, row };
}
