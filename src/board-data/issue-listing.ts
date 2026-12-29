/**
 * The paged read of the issue listing, and the proof that it is complete: every page is walked by its cursor, and the rows are counted against the tracker's own total before any consumer reads them.
 */
import { rows } from "../plugins/rows.ts";
import { REPO } from "../project/project-identity.ts";
import { gh } from "./checkout-commands.ts";
import type { GhRun } from "./checkout-commands.types.ts";
import type { IssueNode, IssueRow, IssuesDependencies, IssueWalk, IssueWalkSource } from "./issue-listing.types.ts";

/**
 * A backstop against a cursor that never ends, not a cap on the tracker: 500 pages is 50,000 issues.
 */
const MAX_ISSUE_PAGES = 500;

/** Every issue in the repository, open and closed, or a thrown refusal that names why it could not prove the listing complete.
 *
 * gh issue list cannot page, so the rows are walked by cursor and counted against the tracker's own totalCount. A
 * higher limit only moves the cliff, and a short listing is refused, never read as whole.
 *
 * @param deps the reads
 * @param deps.run the gh call, which a test hands in as recorded pages
 * @param deps.repo the tracker asked, owner/name, which defaults to the home tracker
 */
export function issues({ run = gh, repo: repository = REPO }: IssuesDependencies = {}) {
  const nodes: IssueNode[] = [];
  const totalCount = walkedTotalOf({ run, repo: repository, nodes });
  const numbers = new Set(nodes.map((n) => n.number));
  if (nodes.length !== totalCount || numbers.size !== nodes.length) {
    throw new Error(`board-data: the issue listing holds ${nodes.length} rows (${numbers.size} distinct) against the `
      + `${totalCount} the tracker reports, so it could not be proved complete and this document would report on `
      + "part of the tracker. Re-run; do not read a partial listing as the whole.");
  }
  return nodes.map(issueRow);
}

export function walkedTotalOf({ run, repo, nodes }: IssueWalkSource): number {
  try {
    return walkIssuePages({ run, repo, nodes });
  } catch (error) {
    throw new Error(`board-data: the issue listing failed after ${nodes.length} rows, so it could not be proved `
      + `complete and this document would report on part of the tracker: ${(error as Error).message}`, { cause: error });
  }
}

function walkIssuePages({ run, repo, nodes }: IssueWalkSource): number {
  let walk: IssueWalk = { after: null, totalCount: 0, done: false };
  for (let pageIndex = 0; pageIndex < MAX_ISSUE_PAGES; pageIndex++) {
    walk = nextWalk(walk, { run, repo, nodes });
    if (walk.done) break;
  }
  return walk.totalCount;
}

function nextWalk(walk: IssueWalk, { run, repo, nodes }: IssueWalkSource): IssueWalk {
  const page = issuePage(run, walk.after, repo);
  nodes.push(...page.nodes);
  if (!page.pageInfo.hasNextPage) return { after: walk.after, totalCount: page.totalCount, done: true };
  if (!page.pageInfo.endCursor || page.pageInfo.endCursor === walk.after) throw new Error("the cursor did not advance");
  return { after: page.pageInfo.endCursor, totalCount: page.totalCount, done: false };
}

/**
 * Reads one page of the issue listing and refuses a page of the wrong shape. An absent pageInfo must not read as
 * "this was the last page", so it is part of the shape.
 *
 * @param run the gh listing
 * @param after the cursor of the page before, or null for the first page
 * @param repository the tracker, as owner/name
 */
function issuePage(run: GhRun, after: string | null, repository: string) {
  const body = rows().issuePageOf({ repo: repository, after, run });
  const page = body?.data?.repository?.issues;
  const isMalformedPage = !page || !Array.isArray(page.nodes) || !Number.isSafeInteger(page.totalCount)
    || typeof page.pageInfo?.hasNextPage !== "boolean";
  if (isMalformedPage) {
    throw new Error(`unexpected response shape: ${JSON.stringify(body).slice(0, 200)}`);
  }
  return page;
}

/**
 * One issue in the shape `gh issue list --json` returned, which is what every consumer reads.
 *
 * closedAt is null for an open issue, and every reader gates it on the state or takes `?? null`, so the two read the same.
 *
 * @param node one issue as the page query returned it
 */
export function issueRow(node: IssueNode): IssueRow {
  if (node.labels.totalCount > node.labels.nodes.length) {
    throw new Error(`#${node.number} carries ${node.labels.totalCount} labels and only ${node.labels.nodes.length} were read`);
  }
  const { labels, ...rest } = node;
  return { ...rest, labels: labels.nodes, labelNames: labels.nodes.map((label) => label.name) };
}
