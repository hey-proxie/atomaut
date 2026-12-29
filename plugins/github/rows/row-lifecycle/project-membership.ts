/**
 * Kept out of `row-file.ts` on purpose: `row-file` imports `work-gate.ts`, which reaches `ci-failure-class.ts` again, so `ci-failure-class` importing `row-file` closes a cycle that crashes `claim-stall-tick.ts` at load.
 * It spawns nothing: the caller hands in the `gh` reader, as the adapter does.
 */
import type { BoardMembershipItem } from "../../../../src/plugins/contracts/code-host-rows/answer-shapes.types.ts";
import type { ReadGh, RowsTracker as Tracker } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { CursorCarrying, IsIssueOnBoardArguments, MembershipAnswer, PageOfMembershipResult, ProjectItemCarrying, ProjectItemRead, ProjectItemsConnection, ProjectItemsPageArguments, ProjectItemsPageResult, SearchPageArguments } from "./project-membership.types.ts";

/** Project items asked for per request; `fetchIssueBoardStatus` pages past it rather than trusting it. */
export const PROJECT_ITEMS_PAGE = 100;

/**
 * Is issue `issueNumber` on the tracker's Project AT ALL, whatever its Status? `fetchIssueBoardStatus` cannot answer that: its `null` is
 * "not on the board" AND "on it with no Status", and a retry that cannot tell them apart adds an item that is already there. Throws when unreadable.
 * @param issueNumber the issue's number
 * @param deps the gh reader and the tracker whose Project is asked
 * @param deps.read the gh reader
 * @param deps.tracker the tracker whose Project is asked
 */
export function isIssueOnBoard(issueNumber: number, { read, tracker }: IsIssueOnBoardArguments): boolean {
  return boardItemOf(issueNumber, read, tracker) !== undefined;
}

/**
 * The issue's item on the tracker's Project, read page by page until it is found or the pages run out; `undefined` when it is not on the board.
 * @param issueNumber the issue's number
 * @param read the gh reader
 * @param tracker the tracker whose Project is asked
 */
export function boardItemOf(issueNumber: number, read: ReadGh, tracker: Tracker): BoardMembershipItem | undefined {
  let cursor: string | null = null;
  do {
    const step = searchPage(issueNumber, cursor, { read, tracker });
    if ("cursor" in step) cursor = step.cursor;
    else return step.item;
  } while (cursor !== null);
  return undefined;
}

/** The item of issue `issueNumber` on the page of its `projectItems` that starts after `cursor`, read by `read` for the project of `tracker`, or the cursor of the page after it (`null` for the last). */
function searchPage(issueNumber: number, cursor: string | null, { read, tracker }: SearchPageArguments): ProjectItemCarrying | CursorCarrying {
  const page = projectItemsPage({ issueNumber, cursor, read, repo: tracker.repo });
  const item = page.nodes.find((n) => isBoardOf(tracker, n?.project));
  return item ? { item } : { cursor: page.hasNextPage ? page.endCursor : null };
}

/**
 * One page of the issue's `projectItems`. Throws, never guesses, on a failed call or an unexpected shape.
 * @param params the request
 * @param params.issueNumber the issue's number
 * @param params.cursor the cursor the page starts after, or null for the first page
 * @param params.read the gh reader
 * @param params.repo the tracker the issue lives in
 */
function projectItemsPage({ issueNumber, cursor, read, repo }: ProjectItemsPageArguments): ProjectItemsPageResult {
  const [owner, name] = repo.split("/", 2);
  const after = cursor === null ? "" : `, after: "${cursor}"`;
  const query = `query { repository(owner: "${owner}", name: "${name}") { issue(number: ${issueNumber}) `
    + `{ projectItems(first: ${PROJECT_ITEMS_PAGE}${after}) { pageInfo { hasNextPage endCursor } `
    + `nodes { project { number owner { ... on Organization { login } ... on User { login } } } fieldValueByName(name: "Status") `
    + `{ ... on ProjectV2ItemFieldSingleSelectValue { name } } } } } } }`;
  const raw = readMembership(issueNumber, query, read);
  return pageOfMembership(issueNumber, raw);
}

/** What `read` prints for the GraphQL `query` of issue `issueNumber`'s Project membership; THROWS, refusing to guess whether it boarded, when `read` is refused. */
function readMembership(issueNumber: number, query: string, read: ReadGh): string {
  try {
    return read(["api", "graphql", "-f", `query=${query}`]);
  } catch (error) {
    throw new Error(`row-file: could not read #${issueNumber}'s Project membership -- refusing to guess `
      + `whether it boarded. ${(error as Error).message}`, { cause: error });
  }
}

/** The page of `projectItems` that the response `raw` for issue `issueNumber` carries. Throws, never guesses, on a response that is not JSON or not the shape asked for. */
function pageOfMembership(issueNumber: number, raw: string): PageOfMembershipResult {
  const parsed = parsedMembership(issueNumber, raw);
  const items = projectItemsOf(issueNumber, parsed);
  const endCursor = items.pageInfo?.endCursor ?? null;
  const hasNextPage = items.pageInfo?.hasNextPage === true;
  if (hasNextPage && endCursor === null) {
    throw new Error(`row-file: gh reports more Project items for #${issueNumber} but no cursor to read them `
      + "-- refusing to guess whether it is on the Project.");
  }
  return { nodes: items.nodes, hasNextPage, endCursor };
}

function projectItemsOf(issueNumber: number, parsed: MembershipAnswer | null): ProjectItemsConnection {
  const items = parsed?.data?.repository?.issue?.projectItems;
  if (items === undefined || !Array.isArray(items?.nodes)) {
    throw new TypeError(`row-file: gh's Project-membership response for #${issueNumber} did not have the `
      + `expected shape -- refusing to guess. Got: ${JSON.stringify(parsed).slice(0, 300)}`);
  }
  return items;
}

/** `raw` as JSON; THROWS, refusing to guess, when the Project-membership response for issue `issueNumber` is not JSON. */
function parsedMembership(issueNumber: number, raw: string): MembershipAnswer | null {
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(`row-file: gh's Project-membership response for #${issueNumber} was not JSON -- `
      + `refusing to guess. First 200 chars: ${raw.slice(0, 200)}`, { cause: error });
  }
}

/**
 * @param tracker the tracker whose Project the item must be on
 * @param project the item's Project as GitHub names it, or undefined
 */
function isBoardOf(tracker: Tracker, project: ProjectItemRead | undefined): boolean {
  if (project?.number !== tracker.board.number) return false;
  const login = project.owner?.login;
  return typeof login !== "string" || login.toLowerCase() === tracker.board.owner.toLowerCase();
}
