/**
 * A row, a pull request's view or a comment as `gh` or GraphQL answered it, passed once through `presentFields` where it is parsed, so that a field there is nothing for is one that is left out.
 */
import { presentFields } from "../present-fields.ts";
import type { RowParts } from "./present-row.types.ts";

/**
 * Each of `answered`, presented as a row; what is not a list is answered as it is.
 * @param answered the list as it was parsed
 */
export const presentedRows = <Row>(answered: Row[]): Row[] => (Array.isArray(answered) ? answered.map((row) => presentedRow<Row>(row)) : answered);

/**
 * `answered` with its comments and checks presented. A list the answer does not carry stays absent.
 * @param answered the row as it was parsed
 */
export function presentedRow<Row>(answered: unknown): Row {
  const row = presentFields<RowParts>(answered);
  if (typeof row !== "object" || row === null) return row as Row;
  return { ...row, ...(row.comments !== undefined && { comments: presentedComments(row.comments) }), ...(Array.isArray(row.statusCheckRollup) && { statusCheckRollup: presentedEach(row.statusCheckRollup) }) } as Row;
}

/** Each of `list`, presented. */
const presentedEach = (list: readonly unknown[]): unknown[] => list.map((one) => presentFields<unknown>(one));

/** `comments` as `gh` prints them, or as a connection holds them. */
function presentedComments(comments: NonNullable<RowParts["comments"]>): RowParts["comments"] {
  if (Array.isArray(comments)) return presentedEach(comments);
  return Array.isArray(comments.nodes) ? { ...comments, nodes: presentedEach(comments.nodes) } : comments;
}
