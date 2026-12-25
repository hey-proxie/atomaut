import type { AsyncRowsRun } from "../../../src/plugins/contracts/code-host-rows-facts.types.ts";

const LABEL_ABSENT = /Label does not exist/i;

/**
 * The state, labels and comments of a row.
 * Each comment is printed as ONE line (`tojson`), however `gh` formats an object: `--paginate` prints the results of each page one after another.
 * @param row the row to read
 * @param row.repo the repository, as `owner/name`
 * @param row.number the number of the row's issue
 * @param row.run the async executor that runs `gh`, as the caller hands it in
 */
export async function readRowAsync({ repo, number, run }: { repo: string; number: number; run: AsyncRowsRun }): Promise<{ state: string; labels: string[]; comments: { body: string; createdAt: string; authorAssociation: string }[] }> {
  const path = issuePath({ repo, number });
  const issue = JSON.parse(await run(["api", path, "--jq", "{state: .state, labels: [.labels[].name]}"]));
  const lines = (await run(["api", "--paginate", `${path}/comments`, "--jq", ".[] | {body, createdAt: .created_at, authorAssociation: .author_association} | tojson"])).split("\n");
  const comments = lines.filter((line) => line.trim() !== "").map((line) => JSON.parse(line));
  return { state: String(issue.state), labels: issue.labels, comments };
}

/**
 * The REST path of the row's issue; a row is a pair a program was configured with, but a path is only built from a well-formed one.
 * @param row the row whose issue is addressed
 * @param row.repo the repository, as `owner/name`
 * @param row.number the number of the issue in it
 */
function issuePath({ repo, number }: { repo: string; number: number }): string {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !Number.isSafeInteger(number) || number < 1) throw new TypeError(`github writer: ${repo}#${number} is not a row`);
  return `repos/${repo}/issues/${number}`;
}

export async function commentOnRowAsync({ repo, number, body, run }: { repo: string; number: number; body: string; run: AsyncRowsRun }): Promise<void> {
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
export async function removeLabelAsync({ repo, number, label, run }: { repo: string; number: number; label: string; run: AsyncRowsRun }): Promise<void> {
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
  const failure = (error ?? {}) as { stderr?: unknown; message?: unknown };
  return `${typeof failure.stderr === "string" ? failure.stderr : ""} ${typeof failure.message === "string" ? failure.message : ""}`;
}

export async function addLabelAsync({ repo, number, label, run }: { repo: string; number: number; label: string; run: AsyncRowsRun }): Promise<void> {
  await run(["api", "--method", "POST", `${issuePath({ repo, number })}/labels`, "-f", `labels[]=${label}`]);
}

export async function issueCommentsAsync({ repo, number, run }: { repo: string; number: number; run: AsyncRowsRun }): Promise<any[]> {
  const row = JSON.parse(await run(["issue", "view", String(number), "-R", repo, "--json", "comments"]));
  return Array.isArray(row?.comments) ? row.comments : [];
}

export async function openPullChecksAsync({ repo, limit, run }: { repo: string; limit: number; run: AsyncRowsRun }): Promise<any[]> {
  return JSON.parse(await run(["pr", "list", "-R", repo, "--state", "open", "--json", "number,labels,statusCheckRollup", "--limit", String(limit)]));
}

export async function restGetAsync({ path, run }: { path: string; run: AsyncRowsRun }): Promise<any> {
  return JSON.parse(await run(["api", path]));
}

export async function pullReviewDecisionAsync({ repo, number, run }: { repo: string; number: number; run: AsyncRowsRun }): Promise<string | null> {
  return JSON.parse(await run(["pr", "view", String(number), "--repo", repo, "--json", "reviewDecision"])).reviewDecision ?? null;
}

/**
 * The operations of this group. Each rejects as its run does, and the caller's allowlist (`chairman-watch reads only`) refuses the argument lists they build before a process is started.
 */
export const messagingRows = { readRowAsync, commentOnRowAsync, removeLabelAsync, addLabelAsync, issueCommentsAsync, openPullChecksAsync, restGetAsync, pullReviewDecisionAsync };
