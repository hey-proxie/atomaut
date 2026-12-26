import type { AnsweringRun } from "../../../../src/plugins/contracts/code-host-rows-facts.types.ts";
import type { LabelName } from "../index.types.ts";

/** A row as `gh issue view` prints it for a trace: its number, state, title, body, and labels. */
export type RowSnapshot = { number: number; state: string; title: string; body: string; labels: LabelName[] };

/** The arguments of a `gh api` call: the arguments after the verb, which are a path and its parameters. */
export type ApiCallArguments = { args: readonly string[] };

/** The arguments of a conditional GET of a path: the path, the tag held for it, and the runner that answers. */
export type ConditionalGetArguments = { path: string; etag: string | null; run: AnsweringRun };

/** The arguments of a comment on a row, whose body is given on standard input. */
export type RowCommentArguments = { repo: string; number: string | number; body: string; run: AnsweringRun };
/** One call a test's answering run received: its arguments, and the standard input it was given. */
export type AnsweringCall = { args: readonly string[]; input: string | undefined };

/** The closed issues a test's GitHub holds: each one's number, when it closed, and when it was last updated. */
export type ClosedIssueListing = { number: number; closedAt: string; updatedAt: string }[];
