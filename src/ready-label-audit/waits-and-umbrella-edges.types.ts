/** A listed open issue with the two fields a wait can live in: its number, body, and the issues that block it. */
export type IssueWithWaits = { number?: number; body?: string; blockedBy?: { totalCount?: number } };

/** An open row with the fields the umbrella-edge check reads: its number, body, labels and the rows that block it. */
export type RowWithEdges = { number: number, body?: string, labels?: ({ name?: string } | string)[], blockedBy?: { nodes?: { number?: number, state?: string }[] } };

/** The rows to check for umbrella edges, and the reader of when each edge was added. */
export type UmbrellaEdgeInput = { rows: RowWithEdges[]; addedAt: (holder: number, blocker: number) => string; };

/** An edge from a row onto a blocker added after the filing tool began to refuse it: the holder, the blocker, its done-when count, and when it was added. */
export type UmbrellaEdge = { holder: number; blocker: number; doneWhens: number; addedAt: string; };
