/**
 * Reads one page of the board's `gh api graphql` answer into its items, the Status option names and the paging state. A response it does not recognise is refused, never read as a short or empty board.
 */
import { describeGraphqlErrors, graphqlErrors, type BoardItem } from "../board/board-snapshot-scope.ts";

export type PageReading = { items: BoardItem[]; statusOptions: string[] | null; hasNextPage: boolean; endCursor: string | null; };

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
  } catch (cause) {
    throw new Error(`board-snapshot: gh's response was not JSON -- refusing to guess. `
      + `First 200 chars: ${raw.slice(0, 200)}`, { cause });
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

function itemsNodeOf(parsed: unknown) {
  const itemsNode = (parsed as any)?.data?.organization?.projectV2?.items;
  if (!itemsNode || !Array.isArray(itemsNode.nodes) || !itemsNode.pageInfo) {
    throw new Error(`board-snapshot: gh's response did not have the shape data.organization.projectV2.items -- `
      + `refusing to guess. Got: ${JSON.stringify(parsed).slice(0, 300)}`);
  }
  return itemsNode;
}

function boardItemOf(node: unknown, index: number): BoardItem {
  refuseItemWithoutId(node, index);
  const item = (node as any);
  return {
    itemId: item.id,
    number: typeof item.content?.number === "number" ? item.content.number : null,
    title: typeof item.content?.title === "string" ? item.content.title : null,
    status: statusNameOf(item.fieldValues?.nodes),
    state: typeof item.content?.state === "string" ? item.content.state : null,
  };
}

function refuseItemWithoutId(node: unknown, index: number): void {
  if (typeof (node as any)?.id !== "string") {
    throw new Error(`board-snapshot: item ${index} has no id -- refusing to guess. `
      + `Got: ${JSON.stringify(node).slice(0, 300)}`);
  }
}

function statusNameOf(fieldNodes: unknown): string | null {
  const statusValue = Array.isArray(fieldNodes) ? fieldNodes.find((v: any) => v?.field?.name === "Status") : undefined;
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
  const options = (parsed as any)?.data?.organization?.projectV2?.field?.options;
  if (!Array.isArray(options)) return null;
  return options.map((o: any) => o?.name).filter((n: unknown) => typeof n === "string");
}
