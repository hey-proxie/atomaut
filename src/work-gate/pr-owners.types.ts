/** Reads the branch's stamp: the session that stamped the branch's worktree, or `null`. */
export type StampOf = (branch: string) => string | null;

/** The rows a pull request names as closed, unheld or with none held: each present only when it holds. */
export type ClosingRowsNamed = { closingRowsClosed?: true; closingRowsUnheld?: true; closingRowsNone?: true; };

/** A row that holds a claim: the session that holds it and the row's number. */
export type HeldRow = { session: string; row: number; };

/** How a pull request names a row: by its closing reference, by a `Closes`/`Row:` line of its body, or by the number its branch ends in. */
export type RowNamingVia = "closing" | "stated" | "branch";

/** A row a pull request names, and how it names it. */
export type RowNaming = { row: number; via: RowNamingVia; };

/** The seams of `withEndedLabels`: the live sessions, the ended labels, and where a note to the operator is written. */
export type EndedLabelsSeams = { agents?: () => string[] | null; ended?: () => Map<string, number>; say?: (line: string) => void; };

/** The ended labels that were read: the sessions whose label is gone, with the time each ended. */
export type EndedLabelsRead = { gone: Map<string, number>; };

/** A pull request that reached `ceo`'s rung while it names a live claimant: the repository, the number, the claimant's session and row, and how the row was named. */
export type ResolverDefect = { repo: string, number: number, session: string, row: number, via: RowNamingVia };

/** The title of the row a resolver defect is filed under, and the comment for every pull request after the first. */
export type ResolverDefectText = { title: string; comment: string; };
