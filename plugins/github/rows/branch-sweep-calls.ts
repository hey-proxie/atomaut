/** Each read takes the runner its caller made with its policy, and THROWS when `gh` refuses. */
import type { ListedRow } from "../../../src/plugins/contracts/code-host-rows/answer-shapes.types.ts";
import type { HeadRefsPage, SweptPull } from "../../../src/plugins/contracts/code-host-rows-pullwork.types.ts";
import type { CloseCheckoutPullArguments, CommentOnCheckoutPullArguments, ListedHeadRef, ListedPullNumber, OpenPullNumberOfBranchArguments, OpenPullsForSweepArguments, ParsedJson, PullHeadRefsPageArguments, PullsListedForStopArguments } from "./branch-sweep-calls.types.ts";
import { presentedRows } from "./present-row.ts";

export function openPullNumberOfBranch({ repo, branch, run }: OpenPullNumberOfBranchArguments): number | null {
  const found: unknown = JSON.parse(run(["pr", "list", "--repo", repo, "--head", branch, "--state", "open", "--json", "number"]));
  if (!Array.isArray(found) || found.length === 0) return null;
  return (found[0] as ListedPullNumber).number;
}

/**
 * One page of PR head refs, PROJECTED IN THE REQUEST. `--jq` runs server-side of this process, so the only thing crossing into node is the one field the check reads -- and it stays JSON rather than newline-delimited text so
 * that a MISSING ref arrives as `null` and can be refused. ASCENDING BY CREATION, which is not cosmetic: a PR opened while the walk is in flight shifts every later page of REST's newest-first default down by one.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.page the page to read, counted from 1
 * @param input.pageSize how many pull requests a page holds
 * @param input.run the runner that asks gh for the answer
 */
export function pullHeadRefsPageOf({ repo, page, pageSize, run }: PullHeadRefsPageArguments): HeadRefsPage {
  const raw = run(["api", `repos/${repo}/pulls?state=all&per_page=${pageSize}&sort=created&direction=asc&page=${page}`, "--jq", "[.[] | {ref: .head.ref}]"]);
  const read = jsonParsedFrom(raw);
  if (read === null) return { unreadable: `gh's PR list (page ${page}) was not JSON -- refusing to guess. First 200 chars: ${raw.slice(0, 200)}` };
  if (!Array.isArray(read.parsed)) return { unreadable: `gh's PR list (page ${page}) was not an array -- refusing to guess. Got: ${JSON.stringify(read.parsed).slice(0, 300)}` };
  return headRefsOf(read.parsed, page);
}

function jsonParsedFrom(raw: string): ParsedJson | null {
  try {
    return { parsed: JSON.parse(raw) };
  } catch {
    return null;
  }
}

const refOf = (row: unknown) => (row as ListedHeadRef | undefined)?.ref;

function headRefsOf(entries: unknown[], page: number): HeadRefsPage {
  const missing = entries.findIndex((row) => typeof refOf(row) !== "string");
  if (missing !== -1) return { unreadable: `PR entry ${missing} on page ${page} has no head ref -- refusing to guess. Got: ${JSON.stringify(entries[missing]).slice(0, 200)}` };
  return { refs: entries.map(refOf) as string[] };
}

/**
 * `statusCheckRollup` is DELIBERATELY NOT ASKED for: it unions superseded check runs, so a pull request whose latest run succeeded reads as failing. The pull request's own merge state is the bounded question.
 *
 * @param input the arguments of the read
 * @param input.limit how many open pull requests to list at most
 * @param input.run the runner that asks gh for the answer
 */
export function openPullsForSweep({ limit, run }: OpenPullsForSweepArguments): SweptPull[] {
  const parsed = JSON.parse(run(["pr", "list", "--state", "open", "--limit", String(limit), "--json", "number,headRefName,createdAt,isDraft,labels,mergeStateStatus"]));
  if (!Array.isArray(parsed)) throw new TypeError("gh pr list did not return an array");
  return parsed;
}

export function commentOnCheckoutPull({ number, body, run }: CommentOnCheckoutPullArguments): void {
  run(["pr", "comment", String(number), "--body", body]);
}

/**
 * `gh pr close` without `--delete-branch`, said out loud because the flag's absence is the whole safety property.
 *
 * @param input the arguments of the close
 * @param input.number the pull request's number
 * @param input.run the runner that asks gh for the answer
 */
export function closeCheckoutPull({ number, run }: CloseCheckoutPullArguments): void {
  run(["pr", "close", String(number)]);
}

export function pullsListedForStop({ repo, limit, run }: PullsListedForStopArguments): ListedRow[] {
  const listed: unknown = JSON.parse(run(["pr", "list", "--repo", repo, "--state", "all", "--limit", String(limit), "--json", "number,state,headRefName,title,labels,body"]));
  if (!isListed(listed)) throw new TypeError("`gh pr list` did not print a list");
  return presentedRows(listed);
}

/** Whether `gh pr list` printed `answer` as a list; what each entry holds is what `--json` named, and is not checked. */
function isListed(answer: unknown): answer is ListedRow[] {
  return Array.isArray(answer);
}
