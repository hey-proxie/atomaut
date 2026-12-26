/** One row as a fake writes it: the `gh issue list --json` shape. `labels` may be bare names. */
export type FakeRow = {
  number: number; body?: string | null; labels?: (FakeLabel | string)[]; blockedBy?: { nodes: { number: number; }[]; };
  [more: string]: unknown;
};

/** A label as the connection gives it: its name. */
export type FakeLabel = { name: string; };

/** What a by-label read asked for: the label and the state of the rows it wants. */
export type ByLabelRead = { label: string; state: "OPEN" | "CLOSED"; };

/** What the closed answer read asked for: the connection, and the labels it asked for, one alias each. */
export type ClosedAnswerRead = { kind: "issues" | "pullRequests"; names: string[]; };

/** The paging of a connection's answer: whether another page follows. */
export type ConnectionPaging = { hasNextPage?: boolean; };

/** The state a scan of a selection set is in while it reads the top-level field names. */
export type SelectionScan = { names: string[]; depth: number; word: string };

/** What a rows-since read asked for: the connection, its states and order, the label, the repository, and the page cursor. */
export type RowsSinceRead = {
  kind: "issues" | "pullRequests"; states: string[]; orderBy: "CREATED_AT" | "UPDATED_AT"; label: string | null; repo: string; after: string | null;
};
