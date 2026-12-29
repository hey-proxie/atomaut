import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { AnsweringRun } from "../../../../src/plugins/contracts/code-host-rows-facts.types.ts";

/** The arguments of a marked comment post: the tracker, the row, the marker, the day, and the text. */
export type PostMarkedIssueCommentArguments = { repo: string; issue: number; marker: string; day: string; text: string; run: RowsRun };

/** The arguments of a read of one comment of a tracker. */
export type CommentBodyArguments = { repo: string; id: number; run: RowsRun };

/** A JSON document that parsed, wrapped so that the JSON `null` can be told from text that is not JSON. */
export type ParsedJsonDocument = { parsed: unknown };

/** The arguments of a comment posted on the checkout's own repository row, with its body on standard input. */
export type CommentOnCheckoutRowArguments = { number: string | number; body: string; run: AnsweringRun };

/** What a program answered in a test: its status, what it printed, and any error. */
export type AnsweringOutcome = { status: number | null; stdout?: string; stderr?: string; error?: string };

/** One command an answering run was called with, and the standard input it was given. */
export type CalledCommand = { args: readonly string[]; input: string | undefined };

/** A comment read that is not a comment, shown by what it began with. */
export type NotACommentReadShown = { got: string };

/** A comment read that is not JSON, shown by how it began. */
export type NotJsonReadShown = { head: string };

/** A failed run, with the error document it printed to standard output on it. */
export type FailedRunOutput = { stdout?: string };

/** A comment read that is not a comment, with the message the code host said, if any. */
export type NotACommentReadSaid = { said: unknown };
