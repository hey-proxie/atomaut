import type { AsyncRowsRun } from "../../../src/plugins/contracts/code-host-rows-facts.types.ts";

/** A comment of a row, as `readRowAsync` reads it. */
export type RowCommentRead = { body: string; createdAt: string; authorAssociation: string };

/** The state, labels and comments of a row, as `readRowAsync` reads them. */
export type RowStateRead = { state: string; labels: string[]; comments: RowCommentRead[] };

/** A row, addressed by its repository and its number. */
export type RowAddress = { repo: string; number: number };

/** The arguments of an operation on one row, through the async `run` that calls `gh`. */
export type RepositoryRowAsyncArguments = RowAddress & { run: AsyncRowsRun };

/** The arguments of writing a comment on one row. */
export type RowCommentAsyncArguments = RowAddress & { body: string; run: AsyncRowsRun };

/** The arguments of adding or removing one label of a row. */
export type RowLabelAsyncArguments = RowAddress & { label: string; run: AsyncRowsRun };

/** The arguments of an operation that lists at most `limit` rows of a repository, through the async `run` that calls `gh`. */
export type RepositoryLimitAsyncArguments = { repo: string; limit: number; run: AsyncRowsRun };

/** The arguments of a REST read of one path, through the async `run` that calls `gh`. */
export type RestPathAsyncArguments = { path: string; run: AsyncRowsRun };

/** A row of the fixture `gh`, as the REST reads serve it: its state, its label names, and its comments. */
export type FixtureRow = { state: string; labels: string[]; comments: { body: string; created_at: string; author_association: string }[] };

/** The failures a fixture `gh` can be given: the error to throw for an argument list, or null to run it. */
export type FixtureFailures = { fail?: (argv: readonly string[]) => Error | null };
