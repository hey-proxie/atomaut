/**
 * Reads the items one mutation touches, one request each, and refuses any answer it cannot read as a whole, so a partial list is never taken for "not on the board".
 */
import { rows } from "../plugins/rows.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import { REPO } from "../project/project-identity.ts";
import { isShaped, onlyShapedItems } from "../trace/shaped.ts";
import { describeGraphqlErrors, graphqlErrorFromFailedRun, graphqlErrors } from "./graphql-error-reading.ts";
import type { BoardItem, GhRequest, ProjectItemNode, ProjectItemsPage, StatusValue, TouchedAnswer, TouchedIssue, TouchedItemsDependencies, TouchedItemsReading } from "./touched-item-reading.types.ts";

/**
 * The board is the organization's Project, not a user's: a user-level Project stays behind when a repository moves.
 * The owner is read from the project declaration, not from the repository's name, which matches it only by accident.
 */
export const PROJECT_OWNER = homeProjectDeclaration().boardOwner;
/**
 * Change it together with `PROJECT_OWNER`: one changed alone reads as an empty board rather than a refused one.
 */
export const PROJECT_NUMBER = homeProjectDeclaration().boardNumber;

/**
 * #1275: THE ITEMS A MUTATION TOUCHES, ONE REQUEST EACH, AND NOTHING ELSE ON THE BOARD. No floor applies here: the
 * floor exists because `fieldValues` shares a 100-item page's budget, and one issue's `fieldValueByName` shares its
 * request with nothing. A failed request THROWS.
 * @param issueNumbers the issues to read, one request each
 * @param deps the request the items are read through
 * @param deps.request the code host's request, through which each item is read
 */
export function readTouchedItems(issueNumbers: number[], { request }: TouchedItemsDependencies): TouchedItemsReading {
  const items: BoardItem[] = [];
  const notOnBoard: number[] = [];
  for (const issue of issueNumbers) {
    const item = parseTouchedItem(readTouchedItemText(issue, request), issue);
    if (item) items.push(item);
    else notOnBoard.push(issue);
  }
  return { items, notOnBoard };
}

function readTouchedItemText(issue: number, request: GhRequest): string {
  try {
    return rows().touchedItemTextOf({ owner: PROJECT_OWNER, repo: REPO, project: PROJECT_NUMBER, issue, run: request });
  } catch (error) {
    const graphqlDetail = graphqlErrorFromFailedRun(error);
    throw new Error(`board-snapshot: could not read Project ${PROJECT_NUMBER}'s item for #${issue} -- refusing `
      + `to mutate without a snapshot. ${graphqlDetail ?? (error as Error).message}`, { cause: error });
  }
}

/**
 * #1275: one touched issue's item on this Project, or `null` when the issue is not on it. `null` is a recorded
 * outcome, not a refusal: the mutation still runs, and `moveProjectStatus` already reads the row as not on the board.
 * @param raw the touched issue's raw response text
 * @param issueNumber the issue the response is for
 */
function parseTouchedItem(raw: string, issueNumber: number): BoardItem | null {
  const issue = touchedIssue(raw, issueNumber);
  const node = onlyShapedItems<ProjectItemNode>(issue.projectItems.nodes).find((n) => n.project?.number === PROJECT_NUMBER);
  if (node === undefined) return null;
  return {
    itemId: itemIdOf(node, issueNumber),
    number: issue.number,
    title: typeof issue.title === "string" ? issue.title : null,
    status: statusOf(node),
    state: typeof issue.state === "string" ? issue.state : null,
  };
}

function statusOf(node: ProjectItemNode): string | null {
  const value = isShaped<StatusValue>(node.fieldValueByName) ? node.fieldValueByName : {};
  return typeof value.name === "string" ? value.name : null;
}

function itemIdOf(node: ProjectItemNode, issueNumber: number): string {
  if (typeof node.id !== "string") {
    throw new TypeError(`board-snapshot: #${issueNumber}'s item has no id -- refusing to guess. `
      + `Got: ${JSON.stringify(node).slice(0, 300)}`);
  }
  return node.id;
}

/**
 * Returns the `repository.issue` node of one touched issue's response. It throws on anything else: GraphQL's `errors`
 * are refused before `data` is trusted. The query asks for the organization's Project and checks only its presence,
 * since CI's token cannot read a user-owned one, and `totalCount` is checked so a short list refuses rather than
 * reads as not on the board.
 * @param raw the touched issue's raw response text
 * @param issueNumber the issue the response must be about
 */
function touchedIssue(raw: string, issueNumber: number): TouchedIssue {
  const parsed = parseTouchedResponse(raw, issueNumber);
  const issue = issueOfExpectedShape(parsed, issueNumber);
  refusePartialItemList(issue.projectItems, issueNumber);
  return issue;
}

function issueOfExpectedShape(parsed: unknown, issueNumber: number): TouchedIssue {
  const data = isShaped<TouchedAnswer>(parsed) ? parsed.data : undefined;
  const issue = data?.repository?.issue;
  if (typeof data?.organization?.projectV2?.id !== "string" || !isTouchedIssue(issue, issueNumber)) {
    throw new Error(`board-snapshot: gh's response for #${issueNumber} did not have the shape `
      + "data.organization.projectV2 + data.repository.issue.projectItems for that issue -- refusing to guess. "
      + `Got: ${JSON.stringify(parsed).slice(0, 300)}`);
  }
  return issue;
}

function isTouchedIssue(issue: unknown, issueNumber: number): issue is TouchedIssue {
  if (!isShaped<TouchedIssue>(issue) || issue.number !== issueNumber) return false;
  const items: Partial<ProjectItemsPage> | undefined = issue.projectItems;
  return Array.isArray(items?.nodes) && typeof items.totalCount === "number";
}

function refusePartialItemList(itemsNode: ProjectItemsPage, issueNumber: number) {
  if (itemsNode.nodes.length < itemsNode.totalCount) {
    throw new Error(`board-snapshot: #${issueNumber}'s project items came back ${itemsNode.nodes.length} of `
      + `${itemsNode.totalCount} -- refusing to read a partial list as "not on the board".`);
  }
}

/**
 * One touched issue's raw response, parsed. GraphQL's own `errors` are refused before `data` is trusted, since a 200
 * can carry both, and so can the non-zero exit's stdout.
 * @param raw the touched issue's raw response text
 * @param issueNumber the issue the response is for
 */
function parseTouchedResponse(raw: string, issueNumber: number): unknown {
  const parsed = parseTouchedJson(raw, issueNumber);
  const errors = graphqlErrors(parsed);
  if (errors) {
    throw new Error(`board-snapshot: could not read Project ${PROJECT_NUMBER}'s item for #${issueNumber} -- `
      + "GraphQL returned an error alongside its response, and a partial answer is not a snapshot. "
      + describeGraphqlErrors(errors));
  }
  return parsed;
}

function parseTouchedJson(raw: string, issueNumber: number): unknown {
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(`board-snapshot: gh's response for #${issueNumber} was not JSON -- refusing to guess. `
      + `First 200 chars: ${raw.slice(0, 200)}`, { cause: error });
  }
}
