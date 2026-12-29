import type { ListedIssueField, ListedPullField } from "../../plugins/contracts/code-host-rows-audit.types.ts";

/** Which issues one page of the tracker's listing asks for: the state, the fields, and the milestone when one is named. */
export type IssuePageRequest = { state: "open" | "closed" | "all"; fields: readonly ListedIssueField[]; milestone?: string; };

/** Which pull requests one page of the code repository's listing asks for: the state and the fields. */
export type PullPageRequest = { state: "open" | "closed"; fields: readonly ListedPullField[]; };

/** The answer of a read that either succeeded or said it could not read. */
export type ReadAnswer<Answer extends object> = Answer | { unreadable: string; };

/** A read that may refuse, giving the answer or the reason it could not read. */
export type RefusableRead<Answer extends object> = () => ReadAnswer<Answer>;

/** One page of a listing: the rows it holds, or the reason it could not be read. */
export type PageReader<Row> = (limit: number, what: string) => ReadAnswer<{ rows: Row[] }>;

/** The options of one walk over a listing: the page reader, what it lists, and where it starts and refuses. */
export type ListWalk<Row> = { list: PageReader<Row>; what: string; first?: number; repository?: string; };

/** One step of a walk over a listing: the page reader, the page size asked for, and the asks made so far. */
export type WalkStep<Row> = { list: PageReader<Row>; limit: number; asks: number; maxAsks: number; what: string; repository: string; };

/** What a walk that never reached a short page was listing, and how many times it asked. */
export type EndlessWalkFacts = { what: string; asks: number; };

/** A full page at the ceiling: its size, and what the list is. */
export type LowerBoundFacts = { limit: number; what: string; };
