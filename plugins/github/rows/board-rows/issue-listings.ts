/** The reads that list issues, milestones and pull requests. Each takes the `run` its caller hands it. */

import type { IssuePageAnswer, IssueSince, ListedRow, MilestoneRecord } from "../../../../src/plugins/contracts/code-host-rows/answer-shapes.types.ts";
import type { AllMilestonesArguments, IssuePageArguments, IssuesSinceArguments, PullsListedInArguments, RowsListedInArguments, WindowRowsTextArguments } from "../board-rows.types.ts";
import { presentedRows } from "../present-row.ts";
import { jsonLines } from "./json-lines.ts";

const ISSUES_QUERY = "query($owner:String!,$name:String!,$after:String){repository(owner:$owner,name:$name){"
  + "issues(first:100,after:$after){totalCount pageInfo{hasNextPage endCursor} nodes{number title state createdAt closedAt url "
  + "labels(first:100){totalCount nodes{name}} milestone{number title description dueOn}}}}}";

/**
 * One page of the repository's issues, from `after` (a cursor) or the first. THROWS when the read is refused or is not JSON; the page's shape is the caller's to check.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.after the cursor to read from, or null for the first page
 * @param input.run the runner that asks gh for the answer
 */
export function issuePageOf({ repo, after, run }: IssuePageArguments): IssuePageAnswer {
  const [owner, name] = repo.split("/", 2);
  const arguments_ = ["api", "graphql", "-f", `query=${ISSUES_QUERY}`, "-f", `owner=${owner}`, "-f", `name=${name}`];
  if (after) arguments_.push("-f", `after=${after}`);
  return JSON.parse(run(arguments_));
}

/**
 * Every milestone of `repo`, open and closed. THROWS when the read is refused or is not JSON.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.run the runner that asks gh for the answer
 */
export function allMilestonesOf({ repo, run }: AllMilestonesArguments): MilestoneRecord[] {
  return JSON.parse(run(["api", `repos/${repo}/milestones?state=all`]));
}

/**
 * The newest `limit` rows of `repo` in `state` with the JSON fields `fields` names. THROWS when the read is refused or is not JSON.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.state the state of the rows to list
 * @param input.limit how many rows to list at most
 * @param input.fields the JSON fields to ask for, comma-separated
 * @param input.run the runner that asks gh for the answer
 */
export function rowsListedIn({ repo, state, limit, fields, run }: RowsListedInArguments): ListedRow[] {
  const answered: ListedRow[] = JSON.parse(run(["issue", "list", "--repo", repo, "--state", state, "--limit", String(limit), "--json", fields]));
  return presentedRows(answered);
}

/**
 * The newest `limit` pull requests of `repo` in `state` with the JSON fields `fields` names. THROWS when the read is refused or is not JSON.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.state the state of the pull requests to list
 * @param input.limit how many pull requests to list at most
 * @param input.fields the JSON fields to ask for, comma-separated
 * @param input.run the runner that asks gh for the answer
 */
export function pullsListedIn({ repo, state, limit, fields, run }: PullsListedInArguments): ListedRow[] {
  const answered: ListedRow[] = JSON.parse(run(["pr", "list", "--repo", repo, "--state", state, "--limit", String(limit), "--json", fields]));
  return presentedRows(answered);
}

/**
 * Every issue of `repo` updated since `since`, one JSON object per line, pull requests (which carry a `pull_request` key) left out: paged REST, not capped. Everything filed or closed in the window was UPDATED in the
 * window, so this holds every such row.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.since the time the window starts at
 * @param input.run the runner that asks gh for the answer
 */
export function windowRowsTextOf({ repo, since, run }: WindowRowsTextArguments): string {
  return run(["api", "--paginate", `repos/${repo}/issues?state=all&since=${since}&per_page=100`, "--jq", ".[] | select(.pull_request == null) | { number, state: (.state | ascii_upcase), createdAt: .created_at, closedAt: .closed_at, labels: [.labels[] | { name }] }"]);
}

/**
 * Every issue of `repo` (pull requests left out) updated since `since`, as `{ number, state, author, createdAt, text }` with the title and body as one text.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.since the time the issues are read from
 * @param input.run the runner that asks gh for the answer
 */
export function issuesSinceOf({ repo, since, run }: IssuesSinceArguments): IssueSince[] {
  return jsonLines(run(["api", "--paginate", `repos/${repo}/issues?state=all&since=${since}&per_page=100`, "--jq", String.raw`.[] | select(.pull_request | not) | {number: .number, state: .state, author: .user.login, createdAt: .created_at, text: (.title + "\n" + (.body // ""))}`]));
}
