import type { RowsRun } from "../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { BranchedPullState, LabelEventRead, PullState, RowFacts } from "../../../src/plugins/contracts/code-host-rows-facts.types.ts";
import type { RepositoryArguments, RepositoryLimitArguments, RepositoryRowArguments } from "./index.types.ts";
import type { MiscRows, OpenRestListingArguments, OpenRestPage, OpenRestPageArguments, RepositoryBranchArguments, RowEventsArguments, RowLabelsRemovalArguments } from "./misc-rows.types.ts";
import { withOwnRun } from "./with-own-run.ts";

/** GitHub's largest page: a page that comes back shorter than this is the last one. */
const REST_PAGE_SIZE = 100;
/** The most pages one REST listing reads: past it the listing throws, so a caller reads it as INCONCLUSIVE rather than as a list that stopped short. */
const REST_MAX_PAGES = 100;

/** The projection of a row's events: `labeled` and `unlabeled` only, three fields each. */
const ROW_EVENTS_JQ = '.[] | select(.event == "labeled" or .event == "unlabeled") | {event: .event, label: .label.name, at: .created_at}';

/**
 * ONE COMPACT OBJECT PER LINE, not one array: `--slurp` and `--jq` cannot be combined, so `--paginate` concatenates each page's jq output and a per-page ARRAY would produce 57 arrays back to back, which is not a JSON
 * document. Every event embeds the whole issue, body included, so `--jq` runs inside `gh` and what crosses the pipe is four fields per label event. The `select` is a PROJECTION, not a filter on the population.
 */
const REPO_EVENTS_JQ = '.[] | select(.event == "labeled" or .event == "unlabeled")'
  + ' | { number: .issue.number, event: .event, label: .label.name, at: .created_at }';

/**
 * The operations of this group, each running on the `run` its caller hands it, or on `own` (the plugin's `gh`) when it hands none.
 * Each operation THROWS when `gh` refuses: what a caller does with a refusal stays in core.
 *
 * @param own the plugin's own `gh` runner, used when a caller hands none
 */
export function miscRowsOf(own: RowsRun): MiscRows {
  return {
    labelEventsOf: withOwnRun(labelEventsOf, own), removeLabelsFromRow: withOwnRun(removeLabelsFromRow, own), closingTimelineTextOf: withOwnRun(closingTimelineTextOf, own), closedRowListingTextOf: withOwnRun(closedRowListingTextOf, own),
    labelEventLogTextOf: withOwnRun(labelEventLogTextOf, own), pullStatesOf: withOwnRun(pullStatesOf, own), pullStatesOfBranchIn: withOwnRun(pullStatesOfBranchIn, own), rowFactsIn: withOwnRun(rowFactsIn, own), openRestListingOf: withOwnRun(openRestListingOf, own),
    rowBodyIn: withOwnRun(rowBodyIn, own),
  };
}

export function rowBodyIn({ repo, number, run }: RepositoryRowArguments): string {
  const read = JSON.parse(run(["issue", "view", String(number), "--repo", repo, "--json", "body"]));
  return String(read?.body ?? "");
}

export function openRestListingOf({ repo, kind, run }: OpenRestListingArguments): object[] {
  return openRestRowsFrom({ repo, kind, run }, 1, []);
}

/**
 * The open rows of the listing from `page` on, with the rows of the pages before it in `rows`. THROWS past the most pages a listing reads.
 *
 * @param listing the listing to read
 * @param page the page to read next, from 1
 * @param rows the rows of the pages already read
 */
function openRestRowsFrom(listing: OpenRestListingArguments, page: number, rows: object[]): object[] {
  if (page > REST_MAX_PAGES) throw new Error(`the open ${listing.kind} of ${listing.repo} run past ${REST_MAX_PAGES} pages`);
  const read = readOpenRestPage({ ...listing, page });
  const all = [...rows, ...read.rows];
  return read.isLast ? all : openRestRowsFrom(listing, page + 1, all);
}

/**
 * Reads one page of a listing of the open rows, and says whether it was the last page. THROWS when the page is not a list.
 *
 * @param args the listing and the page to read
 * @param args.repo the repository as `owner/name`
 * @param args.kind whether the listing is of issues or of pull requests
 * @param args.page the page number to read, from 1
 * @param args.run the runner that calls `gh` and returns its output
 */
function readOpenRestPage({ repo, kind, page, run }: OpenRestPageArguments): OpenRestPage {
  const batch: unknown = JSON.parse(run(["api", `repos/${repo}/${kind}?state=open&per_page=${REST_PAGE_SIZE}&page=${page}`]));
  if (!Array.isArray(batch)) throw new TypeError(`the open ${kind} of ${repo} did not come back as a list`);
  return { rows: (batch as object[]).filter((row) => kind === "pulls" || !("pull_request" in row)), isLast: batch.length < REST_PAGE_SIZE };
}

export function rowFactsIn({ repo, number, run }: RepositoryRowArguments): RowFacts {
  return JSON.parse(run(["issue", "view", String(number), "--repo", repo, "--json", "body,labels,state,closedAt"]));
}

export function pullStatesOfBranchIn({ repo, branch, run }: RepositoryBranchArguments): PullState[] {
  const found = JSON.parse(run(["pr", "list", "--repo", repo, "--head", branch, "--state", "all", "--json", "number,state"]));
  return Array.isArray(found) ? found : [];
}

export function pullStatesOf({ repo, limit, run }: RepositoryLimitArguments): BranchedPullState[] {
  return JSON.parse(run(["pr", "list", "--repo", repo, "--state", "all", "--limit", String(limit), "--json", "number,state,headRefName"]));
}

export function labelEventLogTextOf({ repo, run }: RepositoryArguments): string {
  return run(["api", "--paginate", `repos/${repo}/issues/events?per_page=100`, "--jq", REPO_EVENTS_JQ]);
}

/**
 * `stateReason` is asked for, or a NOT_PLANNED row can never be seen.
 *
 * @param args the repository and how many closed rows to list
 * @param args.repo the repository as `owner/name`
 * @param args.limit the most closed rows to list
 * @param args.run the runner that calls `gh` and returns its output
 */
export function closedRowListingTextOf({ repo, limit, run }: RepositoryLimitArguments): string {
  return run(["issue", "list", "--repo", repo, "--state", "closed", "--limit", String(limit), "--json", "number,title,closedAt,stateReason"]);
}

export function closingTimelineTextOf({ repo, number, run }: RepositoryRowArguments): string {
  return run(["api", "graphql", "-f", `query=${closingTimelineQuery(repo, number)}`]);
}

/**
 * The GraphQL query that reads the closing events of row `number`, last 30, with the pull request behind each.
 *
 * @param repository the repository as `owner/name`
 * @param number the row whose closing events are read
 */
function closingTimelineQuery(repository: string, number: number): string {
  const [owner, name] = repository.split("/", 2);
  return `query{repository(owner:"${owner}",name:"${name}"){issue(number:${number}){`
    + "timelineItems(last:30,itemTypes:[CLOSED_EVENT]){nodes{... on ClosedEvent{closer{"
    + "... on PullRequest{number headRefName merged createdAt labels(first:50){nodes{name}}}}}}}}}}";
}

export function removeLabelsFromRow({ repo, number, labels, run }: RowLabelsRemovalArguments): void {
  run(["issue", "edit", String(number), "--repo", repo, ...labels.flatMap((label) => ["--remove-label", label])]);
}

export function labelEventsOf({ repo, row, run }: RowEventsArguments): LabelEventRead[] {
  const out = run(["api", "--paginate", `repos/${repo}/issues/${row}/events`, "--jq", ROW_EVENTS_JQ]);
  return out.split("\n").filter((line) => line.trim() !== "").map((line) => JSON.parse(line) as LabelEventRead);
}
