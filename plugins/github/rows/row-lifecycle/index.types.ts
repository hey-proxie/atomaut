import type { SelectedRow } from "../../../../src/plugins/contracts/code-host-rows/answer-shapes.types.ts";
/** A row number, as a read names it. */
export type RowNumberRead = { number: number };

/** The rows a paged read has collected so far. */
export type CollectedRows<Row = SelectedRow> = { rows: Row[] };

/** One page of the connection a by-label read asks for, with what GitHub said was wrong when it answered no connection. */
export type ByLabelAnswer<Row> = { errors?: { message?: unknown }[]; data?: { repository?: { issues?: { nodes?: Row[]; pageInfo?: { hasNextPage?: boolean; endCursor?: unknown } } } } };
