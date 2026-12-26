import type { ListedIssueField, ListedPullField } from "../plugins/contracts/code-host-rows-audit.types.ts";
import type { LabelledIssue } from "./index.types.ts";

/** The tracker the checks are about, and the code repository its pull requests are read from. */
export type AuditScope = { key: string, repo: string, codeRepo: string };

/** Which issues one page of the tracker's listing asks for: the state, the fields, and the milestone when one is named. */
export type IssuePageRequest = { state: "open" | "closed" | "all"; fields: readonly ListedIssueField[]; milestone?: string; };

/** Which pull requests one page of the code repository's listing asks for: the state and the fields. */
export type PullPageRequest = { state: "open" | "closed"; fields: readonly ListedPullField[]; };

/** The answer of a read that either succeeded or said it could not read. */
export type ReadAnswer<Answer extends object> = Answer | { unreadable: string; };

/** A read that may refuse, giving the answer or the reason it could not read. */
export type RefusableRead<Answer extends object> = () => ReadAnswer<Answer>;

/** A read that gives back a value, run where it is called. */
export type ScopedRead<T> = () => T;

/** One page of a listing: the rows it holds, or the reason it could not be read. */
export type PageReader<Row> = (limit: number, what: string) => ReadAnswer<{ rows: Row[] }>;

/** The options of one walk over a listing: the page reader, what it lists, and where it starts and refuses. */
export type ListWalk<Row> = { list: PageReader<Row>; what: string; first?: number; repository?: string; };

/** One step of a walk over a listing: the page reader, the page size asked for, and the asks made so far. */
export type WalkStep<Row> = { list: PageReader<Row>; limit: number; asks: number; maxAsks: number; what: string; repository: string; };

/** The open issues a checked read returned, with the number GitHub's search index reports. */
export type OpenIssueRead = { issues: LabelledIssue[]; reportedCount: number; };

/** The two sets of open-issue numbers compared: whether they agree, and the numbers in one and not the other. */
export type OpenIssueSetSummary = { agree: boolean; onlyExamined: number[]; onlyReported: number[]; };

/** An issue that carries its state when the listing gave one. */
export type StatedIssue = LabelledIssue & { state?: "OPEN" | "CLOSED"; };

/** A listed row as the read returned it, with each field still unchecked. */
export type UncheckedRowEntry = { number?: unknown, title?: unknown, labels?: unknown, body?: unknown };

/** A ready-rows entry whose number, title, labels and body were checked to be present. */
export type CheckedRowEntry = { number: number; title: string; labels: unknown[]; body: string };

/** A label as GitHub returned it, whose name may be missing. */
export type NamedLabelEntry = { name?: unknown };

/** The read of the open rows carrying one label: what it is for, the label, and the GraphQL selection of each row. */
export type LabelledRowsRead = { what: string; label: string; select: string; };

/** The box that holds the tracker scope in force, or null when none is set. */
export type ActiveScopeBox = { current: AuditScope | null };

/** The read of the open issues or of all of them: the state, and how many issues the first ask requests. */
export type IssueListRequest = { state: "open" | "all"; limit?: number; };

/** What a walk that never reached a short page was listing, and how many times it asked. */
export type EndlessWalkFacts = { what: string; asks: number; };

/** A full page at the ceiling: its size, and what the list is. */
export type LowerBoundFacts = { limit: number; what: string; };
