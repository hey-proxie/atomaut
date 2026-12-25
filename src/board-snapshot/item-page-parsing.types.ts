import type { BoardItem } from "./touched-item-reading.types.ts";

/** One page of the board's items: the items, the Status option names (null when the page lacks the field), and the paging state. */
export type PageReading = { items: BoardItem[]; statusOptions: string[] | null; hasNextPage: boolean; endCursor: string | null; };
