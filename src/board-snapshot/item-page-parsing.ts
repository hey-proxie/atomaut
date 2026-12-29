/**
 * Reads one page of the board's `gh api graphql` answer into its items, the Status option names and the paging state. A response it does not recognise is refused, never read as a short or empty board.
 */
import { isShaped, onlyShapedItems } from "../lib/shaped.ts";
import { describeGraphqlErrors, graphqlErrors } from "./graphql-error-reading.ts";
import type { ItemAnswer, ItemContent, ItemsNode, ItemWithId, NamedValue, PageAnswer, PageReading } from "./item-page-parsing.types.ts";
import type { BoardItem } from "./touched-item-reading.types.ts";

/**
 * One page of `gh api graphql`'s response, parsed into `BoardItem[]` plus pagination state. It throws on any shape it does not recognise, because a snapshot that silently records fewer items than the board holds looks complete.
 * `errors` is checked before `data` even on an exit-0 answer, because GraphQL can return data and errors together, with null nodes where the token could count an item but not read it, and that would read as an empty board.
 * A draft item has `content: null` and is recorded with `number: null` rather than dropped, since a snapshot that drops rows is the defect the snapshot exists to prevent. A draft's state is null, never defaulted to OPEN, because `statusContradictions` treats an unknown state as neither offender rather than guessing.
 *
 * @param raw the page's raw text from `gh api graphql`
 * @returns the items, the Status option names (null when the page lacks the field), and the pagination state
 */
export function parsePage(raw: string): PageReading {
  const parsed = parseJsonPage(raw);
  refuseGraphqlErrors(parsed);
  const itemsNode = itemsNodeOf(parsed);
  return {
    items: itemsNode.nodes.map((node: unknown, index: number) => boardItemOf(node, index)),
    statusOptions: statusOptionNames(parsed),
    hasNextPage: itemsNode.pageInfo.hasNextPage === true,
    endCursor: typeof itemsNode.pageInfo.endCursor === "string" ? itemsNode.pageInfo.endCursor : null,
  };
}

function parseJsonPage(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(`board-snapshot: gh's response was not JSON -- refusing to guess. `
      + `First 200 chars: ${raw.slice(0, 200)}`, { cause: error });
  }
}

function refuseGraphqlErrors(parsed: unknown): void {
  const errors = graphqlErrors(parsed);
  if (errors) {
    throw new Error(`board-snapshot: GraphQL returned an error alongside its response -- refusing to `
      + `treat a partial answer as complete, even though the request otherwise succeeded. `
      + `${describeGraphqlErrors(errors)}`);
  }
}

function itemsNodeOf(parsed: unknown): ItemsNode {
  const itemsNode = projectOf(parsed)?.items;
  if (!itemsNode || !Array.isArray(itemsNode.nodes) || !itemsNode.pageInfo) {
    throw new Error(`board-snapshot: gh's response did not have the shape data.organization.projectV2.items -- `
      + `refusing to guess. Got: ${JSON.stringify(parsed).slice(0, 300)}`);
  }
  return { nodes: itemsNode.nodes, pageInfo: itemsNode.pageInfo };
}

function projectOf(parsed: unknown) {
  return isShaped<PageAnswer>(parsed) ? parsed.data?.organization?.projectV2 : undefined;
}

function boardItemOf(node: unknown, index: number): BoardItem {
  const item = itemWithId(node, index);
  const content = isShaped<ItemContent>(item.content) ? item.content : {};
  return {
    itemId: item.id,
    number: typeof content.number === "number" ? content.number : null,
    title: typeof content.title === "string" ? content.title : null,
    status: statusNameOf(item.fieldValues?.nodes),
    state: typeof content.state === "string" ? content.state : null,
  };
}

function itemWithId(node: unknown, index: number): ItemWithId {
  if (!isItemWithId(node)) {
    throw new TypeError(`board-snapshot: item ${index} has no id -- refusing to guess. `
      + `Got: ${JSON.stringify(node).slice(0, 300)}`);
  }
  return node;
}

const isItemWithId = (node: unknown): node is ItemWithId => isShaped<ItemAnswer>(node) && typeof node.id === "string";

function statusNameOf(fieldNodes: unknown): string | null {
  const statusValue = Array.isArray(fieldNodes) ? onlyShapedItems<NamedValue>(fieldNodes).find((v) => v.field?.name === "Status") : undefined;
  return typeof statusValue?.name === "string" ? statusValue.name : null;
}

/**
 * The live `Status` option names off one page, or null when the page did not carry the field. It returns null rather than an empty list, so a response that never contained the options is not reported as a board that lost its whole vocabulary.
 * It is its own function because the complexity gate holds `parsePage` at its limit.
 *
 * @param parsed the whole parsed GraphQL response
 * @returns the option names, or null when the response has no options list
 */
function statusOptionNames(parsed: unknown): string[] | null {
  const options = projectOf(parsed)?.field?.options;
  if (!Array.isArray(options)) return null;
  return onlyShapedItems<NamedValue>(options).map((o) => o.name).filter((n) => typeof n === "string");
}
