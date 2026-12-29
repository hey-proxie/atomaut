import type { BoardItem } from "./touched-item-reading.types.ts";

/** One page of the board's items: the items, the Status option names (null when the page lacks the field), and the paging state. */
export type PageReading = { items: BoardItem[]; statusOptions: string[] | null; hasNextPage: boolean; endCursor: string | null; };

/** The answer of one page, as far as it is read. Each leaf is checked where it is read. */
export type PageAnswer = { data?: { organization?: { projectV2?: { items?: Partial<ItemsNode>; field?: { options?: unknown } } } } };

/** The items connection of a page. */
export type ItemsNode = { nodes: unknown[]; pageInfo: { hasNextPage?: unknown; endCursor?: unknown } };

/** One item as the page carries it, each field still to be checked. A draft's content is null. */
export type ItemAnswer = { id?: unknown; fieldValues?: { nodes?: unknown }; content?: unknown };

/** What is read of the content of an item. */
export type ItemContent = { number?: unknown; title?: unknown; state?: unknown };

/** One field value of an item, or one option of the Status field. */
export type NamedValue = { name?: unknown; field?: { name?: unknown } };

/** An item whose id was checked. */
export type ItemWithId = ItemAnswer & { id: string };
