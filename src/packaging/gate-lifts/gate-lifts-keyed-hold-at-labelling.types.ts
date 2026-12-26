/** A release the gate asked for: the pull request's number, the session that holds it and its declared repository key, if any. */
export type Release = { number: number; session: string; repoKey: string | undefined };

/** The options of a keyed pull request: when its hold comment was posted, and the fields that replace the raw item's defaults. */
export type KeyedPrOptions = { heldAt: number; extra?: Record<string, unknown> };

/** A GitHub issue as the fake `gh` answers it: its state, and when it merged and closed. */
export type Issue = { state: "open" | "closed"; merged_at: string | null; closed_at: string | null };

/** The pull requests one tick reads: the first repository's, and the declared repositories' keyed ones. */
export type TickPullRequests = { prs?: Record<string, unknown>[]; keyed?: Record<string, unknown>[] };

/** The flags of one tick: whether the fake `release` reports success. */
export type TickFlags = { ok?: boolean };

/** An order the tick asked for, as the tests read it: its session and the subject it concerns. */
export type TickOrder = { session: string; subject: string };

/** Anything with a subject, such as an order, so the stale ones can be picked out. */
export type OrderWithSubject = { subject: string };

/** A negative control: its name, the keyed pull request it is given and the issues `gh` answers for. */
export type NegativeControl = { name: string; pr: Record<string, unknown>; issues: Record<string, Issue> };
