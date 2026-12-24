/**
 * The paged read of the issue listing, and the proof that it is complete: every page is walked by its cursor, and the rows are counted against the tracker's own total before any consumer reads them.
 */
import { rows } from "../plugins/rows.ts";

/**
 * A backstop against a cursor that never ends, not a cap on the tracker: 500 pages is 50,000 issues.
 */
const MAX_ISSUE_PAGES = 500;

export function walkedTotalOf({ run, repo, nodes }: { run: (args: string[]) => string; repo: string; nodes: any[]; }): number {
  try {
    return walkIssuePages({ run, repo, nodes });
  } catch (cause) {
    throw new Error(`board-data: the issue listing failed after ${nodes.length} rows, so it could not be proved `
      + `complete and this document would report on part of the tracker: ${(cause as Error).message}`, { cause });
  }
}

function walkIssuePages({ run, repo, nodes }: { run: (args: string[]) => string; repo: string; nodes: any[] }): number {
  let walk: IssueWalk = { after: null, totalCount: 0, done: false };
  for (let pageIndex = 0; pageIndex < MAX_ISSUE_PAGES; pageIndex++) {
    walk = nextWalk(walk, { run, repo, nodes });
    if (walk.done) break;
  }
  return walk.totalCount;
}

type IssueWalk = { after: string | null; totalCount: number; done: boolean; };

function nextWalk(walk: IssueWalk, { run, repo, nodes }: { run: (args: string[]) => string; repo: string; nodes: any[] }): IssueWalk {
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
 * @param repo the tracker, as owner/name
 */
function issuePage(run: (args: string[]) => string, after: string | null, repo: string) {
  const body = rows().issuePageOf({ repo, after, run });
  const page = body?.data?.repository?.issues;
  const isMalformedPage = !page || !Array.isArray(page.nodes) || !Number.isInteger(page.totalCount)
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
export function issueRow(node: any) {
  if (node.labels.totalCount > node.labels.nodes.length) {
    throw new Error(`#${node.number} carries ${node.labels.totalCount} labels and only ${node.labels.nodes.length} were read`);
  }
  const { labels, ...rest } = node;
  return { ...rest, labels: labels.nodes, labelNames: labels.nodes.map((label: any) => label.name) };
}
