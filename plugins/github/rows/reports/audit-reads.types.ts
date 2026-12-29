import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { ClosingReference, ListedIssueField, ListedPullField } from "../../../../src/plugins/contracts/code-host-rows-audit.types.ts";
import type { LabelName } from "../index.types.ts";

/** The open issue numbers GitHub reports for a repository, as the search lists them. */
export type ReportedOpenIssues = { numbers: number[] };

/** The arguments of a listing of a repository's issues: its state, how many, the fields to print, and an optional milestone. */
export type IssueListingArguments = { repo: string; state: "open" | "closed" | "all"; limit: number; fields: readonly ListedIssueField[]; milestone?: string; what: string; run: RowsRun };

/** The entries of a `--json` list, as `gh` printed them, before each one is read. */
export type ListedEntries = { entries: unknown[] };

/** The parsed answer of a `gh` call that printed JSON. */
export type ParsedAnswer<Answer> = { parsed: Answer };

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
  readNodes: (node: AliasedNode, index: number) => Value;
};

/** The repository node of a GraphQL answer. */
export type RepositoryNode = { node: AliasedNodes };

/** The arguments that read each aliased node of a repository node. */
export type NodesOfArguments<Value> = {
  node: AliasedNodes; alias: string; numbers: number[]; response: string;
  readNodes: (node: AliasedNode, index: number) => Value;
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

/** A pull request that closes a row, as a GraphQL answer names it. */
export type ClosingNode = { number: number; state: string; mergedAt: string | null };

/** One aliased issue or pull request of a repository node, with what the reads here ask of it. */
export type AliasedNode = {
  number?: number;
  closedByPullRequestsReferences?: { nodes?: ClosingNode[] };
  timelineItems?: { nodes?: { createdAt?: string }[] };
  closingIssuesReferences?: { nodes?: { number?: unknown }[] };
};

/** The aliased nodes of a repository node, by alias. */
export type AliasedNodes = Partial<Record<string, AliasedNode>>;

/** GraphQL's answer to a read of aliased sub-queries. */
export type AliasedAnswer = { data?: { repository?: AliasedNodes } };

/** GraphQL's answer to the read of what closes one row. */
export type ClosersAnswer = { data?: { repository?: { issue?: AliasedNode } } };

/** A milestone as the read of titles and descriptions prints it. */
export type DescribedMilestone = MilestoneTitle & { description: string | null };

/** One event of a row's timeline, as far as the arrival of a blocker is read from it. */
export type BlockerTimelineEvent = { event?: string; created_at?: string; blocked_by?: { number?: number } };

/** A row's labels and state as `gh issue view` prints them. */
export type ViewedLabelsAndState = { labels?: LabelName[]; state?: string };

/** An aliased node the answer holds: it names its number. */
export type NumberedNode = AliasedNode & { number: number };
