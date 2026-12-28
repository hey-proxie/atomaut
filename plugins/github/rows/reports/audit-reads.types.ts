import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { AuditUnreadable, ClosingReference, ListedIssueField, ListedPullField } from "../../../../src/plugins/contracts/code-host-rows-audit.types.ts";

/** The open issue numbers GitHub reports for a repository, as the search lists them. */
export type ReportedOpenIssues = { numbers: number[] };

/** The arguments of a listing of a repository's issues: its state, how many, the fields to print, and an optional milestone. */
export type IssueListingArguments = { repo: string; state: "open" | "closed" | "all"; limit: number; fields: readonly ListedIssueField[]; milestone?: string; what: string; run: RowsRun };

/** The entries of a `--json` list, as `gh` printed them, before each one is read. */
export type ListedEntries = { entries: unknown[] };

/** The parsed answer of a `gh` call that printed JSON. */
export type ParsedAnswer = { parsed: unknown };

/** The arguments of a listing of a repository's pull requests: its state, how many, the fields to print. */
export type PullListingArguments = { repo: string; state: "open" | "closed"; limit: number; fields: readonly ListedPullField[]; what: string; run: RowsRun };

/** The arguments of a read about a list of numbers of one repository. */
export type RepositoryNumbersArguments = { repo: string; numbers: number[]; run: RowsRun };

/** The closing references of each number asked for, keyed by the number. */
export type ClosingReferencesResult = { references: Map<number, ClosingReference[]> };

/** The values read for each number asked for, keyed by the number. */
export type ValuesById<Value> = { values: Map<number, Value> };

/** The arguments of one GraphQL round trip for aliased sub-queries of a repository. */
export type AliasedNodesArguments<Value> = {
  repo: string; alias: string; numbers: number[]; select: (number: number) => string; response: string; run: RowsRun;
  readNodes: (node: Record<string, any>, index: number) => Value | AuditUnreadable;
};

/** The repository node of a GraphQL answer. */
export type RepositoryNode = { node: Record<string, any> };

/** The arguments that read each aliased node of a repository node. */
export type NodesOfArguments<Value> = {
  node: Record<string, any>; alias: string; numbers: number[]; response: string;
  readNodes: (node: Record<string, any>, index: number) => Value | AuditUnreadable;
};

/** The times at which each number was last reopened, `null` where it never was. */
export type ReopenedAtResult = { reopenedAt: Map<number, string | null> };

/** The numbers of the pull requests that close each issue asked for. */
export type ClosingIssueNumbersResult = { references: Map<number, number[]> };

/** The arguments of a read of when a label was last added to a row. */
export type NewestLabeledArguments = { repo: string; number: number; label: string; run: RowsRun };

/** The arguments of a read of a milestone by its title. */
export type MilestoneTitleArguments = { repo: string; title: string; run: RowsRun };

/** A milestone that is named by its title. */
export type MilestoneTitle = { title: string };

/** The arguments of a read of when a blocker was added to a row. */
export type BlockedByArguments = { repo: string; holder: number; blocker: number; run: RowsRun };

/** A row's label names and state, as `gh issue view` reports them. */
export type RowLabelsAndState = { labels: string[]; state: string };

/** The arguments of a write of a heartbeat variable of a repository's Actions. */
export type HeartbeatVariableArguments = { repo: string; variable: string; value: string; run: RowsRun };
