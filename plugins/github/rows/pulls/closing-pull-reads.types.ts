import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows.ts";
import type { BuildRowRead, DeclaredRow } from "../../../../src/plugins/contracts/code-host-rows-closing.types.ts";

/** A row a pull request's closing references name, as the read answers it: its number, state, labels, title and the last reopening. */
export type ReferencedRow = { number: number; state: string; labels?: { nodes?: { name: string }[] }; timelineItems?: { nodes?: { createdAt: string }[] }; repository?: { nameWithOwner: string };
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- GitHub gives null for a row with none, and the reads that only ask for the state select none of the three
  title?: string; body?: string | null; milestone?: { title: string } | null; parent?: { number: number } | null };

/** A repository's owner and name, split from its `owner/name`. */
export type RepositoryName = { owner: string; name: string };

/** The arguments of a read of a pull request's merge facts and its closing rows, by its number as text. */
export type PullClosingArguments = { repo: string; number: string; run: RowsRun };

/** The arguments of a read of one issue, by its number. */
export type IssueReadArguments = { repo: string; number: number; run: RowsRun };

/** A row with its declared reading, and its build reading when the title was returned. */
export type DeclaredBuildRow = { row: DeclaredRow; build: BuildRowRead | null };

/** The `__typename` of a node of a read, when the read names one. */
export type TypenameRead = { __typename?: string };
