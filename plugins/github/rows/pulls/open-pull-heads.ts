import type { OpenPullHeads, RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { OpenPullHeadRow, OpenPullListing } from "./open-pull-heads.types.ts";

/**
 * THE OPEN PULL REQUESTS of `repo`, or why they could not be read: a refused `run`, an answer that is not a list, and a list that fills
 * `limit` (a full page may be cut short, so it is refused rather than trusted).
 * It spawns nothing: the spawn stays with whoever owns the runner (`defaultGh` in `worktree-removal.ts`), and `index.test.ts` holds this folder to that.
 * @param repository the repository whose open pull requests are read, as `owner/name`
 * @param run the executor that runs `gh`
 * @param limit the most pull requests the listing returns
 */
export function readOpenPullHeads(repository: string, run: RowsRun, limit: number): OpenPullHeads {
  const listing = listOpenPulls(repository, run, limit);
  if ("failure" in listing) return { read: false, reason: listing.failure };
  const parsed = listing.parsed;
  if (!Array.isArray(parsed)) return { read: false, reason: "the open pull request listing did not return a list" };
  if (parsed.length >= limit) return { read: false, reason: `there are ${limit} or more open pull requests, the listing limit` };
  const rows = parsed as OpenPullHeadRow[];
  return { read: true, pulls: rows.map((row) => ({ number: row.number, url: row.url, headRefName: row.headRefName, labels: (row.labels ?? []).map((label) => label.name) })) };
}

/**
 * The open pull requests `run` lists for `repo`, at most `limit`, parsed; or `failure`, the first line of why `run` refused or its answer was not JSON.
 * @param repository the repository whose open pull requests are read, as `owner/name`
 * @param run the executor that runs `gh`
 * @param limit the most pull requests the listing returns
 */
function listOpenPulls(repository: string, run: RowsRun, limit: number): OpenPullListing {

  try {
    return { parsed: JSON.parse(run(["pr", "list", "--repo", repository, "--state", "open", "--limit", String(limit), "--json", "number,url,headRefName,labels"])) };
  } catch (error) {
    return { failure: `the open pull request listing failed: ${String((error as Error).message).split("\n", 1)[0]}` };
  }
}
