/** The bulk read of every open issue's board membership, page by page. */

import type { ApiBudget, OpenItemSummary } from "../../../../src/ticket-port/port.types.ts";
import type { BudgetReporter, IssueNode, IssuesAnswer, OpenIssuesConnection, PageCursor, Repository } from "../adapter.types.ts";
import { TRACKER } from "./tracker.ts";

/**
 * Every open row's board membership, in an answer this tick already pays for (#2075, #3448): one connection query carries each row's OWN
 * `projectItems`, never the board listing, which lags minutes behind an add.
 */
export const OPEN_ITEMS_QUERY = `
  query($owner: String!, $name: String!, $after: String) {
    # #3448: THE ACCOUNT AND ITS GRAPHQL BUDGET, IN AN ANSWER THIS TICK ALREADY PAYS FOR. \`rateLimit\` is never charged, so the pool-low signal costs no point.
    viewer { login }
    rateLimit { limit remaining resetAt }
    repository(owner: $owner, name: $name) {
      issues(states: OPEN, first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          number title createdAt
          projectItems(first: 10) { totalCount nodes { project { number } } }
        }
      }
    }
  }
`;

/** The pages `readOpenItems` will walk. Beyond this it returns `null`: a partial list is not a reading. */
const OPEN_ITEMS_MAX_PAGES = 10;

export function readOpenItemsOf(repository: Repository, onBudget: BudgetReporter | undefined): OpenItemSummary[] | null {
  try {
    return readOpenItemsFrom(repository, { after: null, page: 0 }, onBudget);
  } catch {
    return null;
  }
}

/** The open items of `repository` on the page `cursor` names and on every page after it, the first page's budget going to `onBudget`; `null` when a page cannot be read or the list is longer than {@link OPEN_ITEMS_MAX_PAGES} pages. THROWS for an answer of another shape. */
function readOpenItemsFrom(repository: Repository, cursor: PageCursor, onBudget: BudgetReporter | undefined): OpenItemSummary[] | null {
  if (cursor.page >= OPEN_ITEMS_MAX_PAGES) return null;
  const issues = readOpenPage(repository, cursor, onBudget);
  if (issues === null) return null;
  const items: OpenItemSummary[] = issues.nodes.map((node) => openItemOf(repository, node));
  if (issues.pageInfo?.hasNextPage !== true) return items;
  const rest = readOpenItemsFrom(repository, { after: issues.pageInfo.endCursor, page: cursor.page + 1 }, onBudget);
  return rest === null ? null : [...items, ...rest];
}

/** The `issues` connection of `repository` at the page `cursor` names, or `null` for an answer with errors or without nodes. The first page's budget goes to `onBudget`. THROWS for an answer that does not parse. */
function readOpenPage(repository: Repository, cursor: PageCursor, onBudget: BudgetReporter | undefined): OpenIssuesConnection | null {
  const arguments_ = ["api", "graphql", "-f", `query=${OPEN_ITEMS_QUERY}`, "-F", `owner=${repository.owner}`, "-F", `name=${repository.name}`];
  if (cursor.after !== null) arguments_.push("-f", `after=${cursor.after}`);
  const parsed: IssuesAnswer | null = JSON.parse(repository.run(arguments_));
  const issues = parsed?.errors ? null : parsed?.data?.repository?.issues;
  if (issues === null || issues === undefined || !Array.isArray(issues.nodes)) return null;
  const budget: ApiBudget | null = cursor.page === 0 ? repository.vocab.pool.fromRateLimitField(parsed?.data) : null;
  if (budget !== null) onBudget?.(budget);
  return issues;
}

/**
 * One open issue's board facts, from its `repository.issues` node. `onBoard` is `null` for a row with more items than the page returned and none of them on the board.
 * @param repository the repository the issue is read in
 * @param node the issue's node in the `issues` connection
 */
function openItemOf(repository: Repository, node: IssueNode): OpenItemSummary {
  const items = node?.projectItems;
  const found = Array.isArray(items?.nodes) && items.nodes.some((n) => n?.project?.number === repository.vocab.board.number);
  const isComplete = Array.isArray(items?.nodes) && items.nodes.length >= Number(items.totalCount);
  return { ref: { tracker: TRACKER, scope: repository.scope, id: node.number }, title: String(node.title ?? ""), openedAtMs: Date.parse(String(node.createdAt)), onBoard: found ? true : (isComplete ? false : null) };
}
