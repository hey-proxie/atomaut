import type { CodeHostRows } from "../../../../src/plugins/contracts/code-host-rows.types.ts";
import type { AimedRun, RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** A closed row that still carries the claim, with the comments the claim record is read from and the pull requests that cross-reference it. */
export type ClosedClaimedRead = ReturnType<CodeHostRows["closedClaimedRowsOf"]>[number];

/** The arguments of a read of closed rows that still carry the claim label. */
export type ClosedClaimedRowsArguments = { repo: string; aim?: string; numbers: number[]; claimLabel: string; run: AimedRun };

/** The reader of a REST path of the repository, with optional `gh` flags. */
export type RestReader = (path: string, flags?: string[]) => any;

/** The reader of a REST path of the repository, with no flags. */
export type RestPageReader = (path: string) => any;

/** A label on an issue, as the REST answer names it. */
export type IssueLabel = { name: string };

/** A pull request that cross-references a row, with its number and title. */
export type CrossReferencingPull = { number: number; title: string };

/** The part of a failed `gh` call that says why it failed: its standard error. */
export type FailedCallDetail = { stderr?: unknown };

/** The arguments of a read of the closed rows carrying any of the named answer labels. */
export type ClosedLabelledRowsArguments = { names: string[]; kind: "issues" | "pullRequests"; run: RowsRun };
