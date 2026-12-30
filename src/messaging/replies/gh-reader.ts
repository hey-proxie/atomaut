/**
 * The reader the watch asks GitHub through: `gh`, run by the code host, with every command checked by the read-only guard before it runs.
 */
import type { AsyncRowsRun } from "../../plugins/contracts/code-host-rows-facts.types.ts";
import { rows } from "../../plugins/rows.ts";
import { isBrokenRed } from "../../pulls/pr-state/red-pr.ts";
import { sincePageSize, type SinceRead } from "../../ticket-port/rows-since.ts";
import type { ListedRow } from "../sources/answers.types.ts";
import { answerOf, isListedRow } from "../sources/stall.ts";
import { assertReadOnlyGh } from "./gh-read-only-guard.ts";
import type { IssueCommentsQuery, LabelledIssuesQuery, MergedPullsQuery, RedPullsQuery } from "./gh-reader.types.ts";
import type { GhRunOptions } from "./index.types.ts";

export const GH_TIMEOUT_MS = 60_000;
const GH_MAX_BUFFER = 64_000_000;

/**
 * What `gh` printed, started by the code host; the environment (and so the account) is the process's own. Asked when the first call is made, not when the reader is.
 * @param argv the arguments after `gh`
 */
const runGh: AsyncRowsRun = (argv) => rows().asyncRunnerWith({ timeoutMs: GH_TIMEOUT_MS, maxBuffer: GH_MAX_BUFFER, echo: false })(argv);

/**
 * The real reader, over `gh`. `run` is injected so a test owns it, and every command it is given has been through `assertReadOnlyGh`.
 * A row's comments are read in full by `issueComments`, because the list returns only the oldest hundred. A red PR is `isBrokenRed` in `red-pr.ts`, and labels are fetched so a `hold:<session>` PR whose only red is the hold's own jobs is not reported as broken.
 * The merged pull requests are read newest-updated first back to `since`, since a connection cannot filter by `mergedAt`: a merge is an update, so none is missed. A window of more rows than `limit` throws, which the summary reads as unread.
 * @param need what the reader runs its commands with
 * @param need.run runs one argument list and resolves with what `gh` printed
 */
export function createGhReader({ run = runGh }: GhRunOptions = {}) {
  const readOnly = readOnlyRunner(run);
  return {
    issuesLabelled: labelledIssues.bind(undefined, readOnly),
    issueComments: issueCommentsOf.bind(undefined, readOnly),
    mergedPullsSince: mergedPullsSinceOf.bind(undefined, readOnly),
    redPulls: redPullsOf.bind(undefined, readOnly),
    api: restReadOf.bind(undefined, readOnly),
  };
}

function readOnlyRunner(run: AsyncRowsRun): AsyncRowsRun {
  return async (argv) => {
    assertReadOnlyGh(argv);
    return run(argv);
  };
}

async function labelledIssues(readOnly: AsyncRowsRun, { repo, label, comments = false, limit = 100 }: LabelledIssuesQuery) {
  const select = `number title url updatedAt${comments ? " comments(first:100){nodes{body createdAt authorAssociation}}" : ""}`;
  return connection(readOnly, { kind: "issues", states: ["OPEN"], label, orderBy: "CREATED_AT", repo, select, newest: limit });
}

async function issueCommentsOf(readOnly: AsyncRowsRun, { repo, number }: IssueCommentsQuery) {
  return rows().issueCommentsAsync({ repo, number, run: readOnly });
}

async function mergedPullsSinceOf(readOnly: AsyncRowsRun, { repo, sinceMs, limit = 100 }: MergedPullsQuery) {
  const maxPages = Math.ceil(limit / sincePageSize()) + 1;
  const pulls = await connection(readOnly, { kind: "pullRequests", states: ["MERGED"], orderBy: "UPDATED_AT", repo, select: "number mergedAt", since: new Date(sinceMs).toISOString(), maxPages });
  return pulls.filter((pull) => Date.parse(String(pull.mergedAt)) >= sinceMs);
}

async function redPullsOf(readOnly: AsyncRowsRun, { repo, limit = 100 }: RedPullsQuery) {
  const checks = await rows().openPullChecksAsync({ repo, limit, run: readOnly });
  return checks.filter(isBrokenRed);
}

async function restReadOf(readOnly: AsyncRowsRun, path: string): Promise<unknown> {
  return rows().restGetAsync({ path, run: readOnly });
}

async function connection(readOnly: AsyncRowsRun, ask: SinceRead): Promise<ListedRow[]> {
  const listed: unknown[] = await rows().readRowsSinceAsync({ ask, run: readOnly });
  return listed.map((row) => answerOf(row, isListedRow));
}
