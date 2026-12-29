import type { OpenPullChecks, RowCommentRead } from "../../../src/plugins/contracts/code-host-rows/answer-shapes.types.ts";
import type { RefusedRunFailure } from "./index.types.ts";
import type { RepositoryLimitAsyncArguments, RepositoryRowAsyncArguments, RestPathAsyncArguments, RowAddress, RowCommentAsyncArguments, RowLabelAsyncArguments, RowStateRead } from "./messaging-rows.types.ts";
import { presentedRows } from "./present-row.ts";

const LABEL_ABSENT = /Label does not exist/i;

/**
 * The state, labels and comments of a row.
 * Each comment is printed as ONE line (`tojson`), however `gh` formats an object: `--paginate` prints the results of each page one after another.
 * @param row the row to read
 * @param row.repo the repository, as `owner/name`
 * @param row.number the number of the row's issue
 * @param row.run the async executor that runs `gh`, as the caller hands it in
 */
export async function readRowAsync({ repo, number, run }: RepositoryRowAsyncArguments): Promise<RowStateRead> {
  const path = issuePath({ repo, number });
  const issue = JSON.parse(await run(["api", path, "--jq", "{state: .state, labels: [.labels[].name]}"]));
  const output = await run(["api", "--paginate", `${path}/comments`, "--jq", ".[] | {body, createdAt: .created_at, authorAssociation: .author_association} | tojson"]);
  const lines = output.split("\n");
  const comments = lines.filter((line) => line.trim() !== "").map((line) => JSON.parse(line));
  return { state: String(issue.state), labels: issue.labels, comments };
}

/**
 * The REST path of the row's issue; a row is a pair a program was configured with, but a path is only built from a well-formed one.
 * @param row the row whose issue is addressed
 * @param row.repo the repository, as `owner/name`
 * @param row.number the number of the issue in it
 */
function issuePath({ repo, number }: RowAddress): string {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !Number.isSafeInteger(number) || number < 1) throw new TypeError(`github writer: ${repo}#${number} is not a row`);
  return `repos/${repo}/issues/${number}`;
}

export async function commentOnRowAsync({ repo, number, body, run }: RowCommentAsyncArguments): Promise<void> {
  await run(["api", "--method", "POST", `${issuePath({ repo, number })}/comments`, "-f", `body=${body}`]);
}

/**
 * A label that is already absent is done (a resumed answer repeats the removal): GitHub says `Label does not exist` with a 404, and ONLY that message is taken as done.
 * @param row the row the label is removed from
 * @param row.repo the repository, as `owner/name`
 * @param row.number the number of the row's issue
 * @param row.label the name of the label to remove
 * @param row.run the async executor that runs `gh`, as the caller hands it in
 */
export async function removeLabelAsync({ repo, number, label, run }: RowLabelAsyncArguments): Promise<void> {
  try {
    await run(["api", "--method", "DELETE", `${issuePath({ repo, number })}/labels/${encodeURIComponent(label)}`]);
  } catch (error) {
    if (!LABEL_ABSENT.test(saidBy(error))) throw error;
  }
}

/**
 * What `gh` said on stderr, else the message.
 * @param error the thrown failure of a refused run
 */
function saidBy(error: unknown): string {
  const failure = new Object(error) as RefusedRunFailure;
  return `${typeof failure.stderr === "string" ? failure.stderr : ""} ${typeof failure.message === "string" ? failure.message : ""}`;
}

export async function addLabelAsync({ repo, number, label, run }: RowLabelAsyncArguments): Promise<void> {
  await run(["api", "--method", "POST", `${issuePath({ repo, number })}/labels`, "-f", `labels[]=${label}`]);
}

export async function issueCommentsAsync({ repo, number, run }: RepositoryRowAsyncArguments): Promise<RowCommentRead[]> {
  const row = JSON.parse(await run(["issue", "view", String(number), "-R", repo, "--json", "comments"]));
  return Array.isArray(row?.comments) ? presentedRows<RowCommentRead>(row.comments) : [];
}

export async function openPullChecksAsync({ repo, limit, run }: RepositoryLimitAsyncArguments): Promise<OpenPullChecks[]> {
  const answered: OpenPullChecks[] = JSON.parse(await run(["pr", "list", "-R", repo, "--state", "open", "--json", "number,labels,statusCheckRollup", "--limit", String(limit)]));
  return presentedRows(answered);
}

export async function restGetAsync({ path, run }: RestPathAsyncArguments): Promise<unknown> {
  return JSON.parse(await run(["api", path]));
}

export async function pullReviewDecisionAsync({ repo, number, run }: RepositoryRowAsyncArguments): Promise<string | null> {
  const view = JSON.parse(await run(["pr", "view", String(number), "--repo", repo, "--json", "reviewDecision"]));
  return view.reviewDecision ?? null;
}

/**
 * The operations of this group. Each rejects as its run does, and the caller's allowlist (`chairman-watch reads only`) refuses the argument lists they build before a process is started.
 */
export const messagingRows = { readRowAsync, commentOnRowAsync, removeLabelAsync, addLabelAsync, issueCommentsAsync, openPullChecksAsync, restGetAsync, pullReviewDecisionAsync };
