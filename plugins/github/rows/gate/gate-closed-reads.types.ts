import type { CodeHostRows } from "../../../../src/plugins/contracts/code-host-rows.types.ts";
import type { AimedRun, ClosedLabelledRow, RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** A closed row that still carries the claim, with the comments the claim record is read from and the pull requests that cross-reference it. */
export type ClosedClaimedRead = ReturnType<CodeHostRows["closedClaimedRowsOf"]>[number];

/** The arguments of a read of closed rows that still carry the claim label. */
export type ClosedClaimedRowsArguments = { repo: string; aim?: string; numbers: number[]; claimLabel: string; run: AimedRun };

/** The reader of a REST path of the repository, with optional `gh` flags. */
export type RestReader = <Answer>(path: string, flags?: string[]) => Answer;

/** The reader of a REST path of the repository, with no flags. */
export type RestPageReader = <Answer>(path: string) => Answer;

/** A label on an issue, as the REST answer names it. */
export type IssueLabel = { name: string };

/** A pull request that cross-references a row, with its number and title. */
export type CrossReferencingPull = { number: number; title: string };

/** The part of a failed `gh` call that says why it failed: its standard error. */
export type FailedCallDetail = { stderr?: unknown };

/** The arguments of a read of the closed rows carrying any of the named answer labels. */
export type ClosedLabelledRowsArguments = { names: string[]; kind: "issues" | "pullRequests"; run: RowsRun };

/** An issue as REST answers it, with what decides whether it is a closed row that still carries the claim. */
export type RestIssue = { state?: string; labels: IssueLabel[]; comments: number };

/** One event of an issue's timeline, as far as a cross-reference is read from it. */
export type CrossReferenceEvent = { event?: string; source?: { issue?: { number: number; title: string; pull_request?: unknown } } };

/** A comment of an issue as REST answers it. */
export type RestComment = { body: string; created_at: string; user?: { login?: string } };

/** A pull request as REST answers it, as far as the branch of its head. */
export type RestPullHead = { head: { ref: string } };

/** A closed row as the aliased read of the answer labels gives it: its labels as a connection. */
export type AnswerLabelledNode = Omit<ClosedLabelledRow, "labels"> & { labels: { nodes: ClosedLabelledRow["labels"] } };

/** GraphQL's answer to the read of the closed rows carrying the answer labels: one connection an alias. */
export type AnswerLabelledAnswer = { errors?: unknown; data?: { repository?: Record<string, { nodes?: AnswerLabelledNode[] }> } };
