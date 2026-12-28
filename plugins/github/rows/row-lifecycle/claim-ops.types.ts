import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The arguments of a write of the whole label set of a row: the repository, the issue's number, the labels it is to carry, and the executor that asks. */
export type RowLabelsWrite = { repo: string; number: number; labels: readonly string[]; run: RowsRun };

/** The arguments of an edit of a row's labels: the labels to take off, the labels to put on, and the executor that asks. */
export type RowLabelsEdit = { repo: string; number: number; remove: readonly string[]; add: readonly string[]; run: RowsRun };

/** The fields of an issue's REST answer that the claim reads, each one possibly absent or of another kind. */
export type RawRestRow = { number?: unknown; title?: unknown; labels?: unknown; state?: unknown };

/** The parsed answer of a `gh` call that printed JSON. */
export type ParsedJson = { parsed: unknown };

/** An answer the claim cannot read, with the words that say why. */
export type Unreadable = { unreadable: string };

/** A comment as the REST answer prints it, where only its body is read. */
export type RawComment = { body?: unknown };

/** A row read whose state is given, as a test reads it. */
export type RowStateRead = { row: { state: string } };

/** A row read whose state may be absent, as a test reads it. */
export type RowOptionalStateRead = { row: { state?: string } };

/** The comments a read gave, as the claim keeps them. */
export type CommentsReading = { comments: string[] };
