/**
 * The shapes the wakes reading passes between its readers, its placement and its report: a transcript and its wakes, a ledger line, a merged pull request, a row
 * and its reading. Every type the wakes tool exports is declared here or in the module it names, and the tool re-exports them.
 */
/** One wake of a session: when it happened, its size in bytes, and the session it was delivered to. */
export type Wake = { at: number, bytes: number, session: string | null };
/** A session's transcript, read or unreadable. */
export type Transcript = { ok: true, file: string, session: string | null, wakes: Wake[], compactions: number } | { ok: false, file: string, session: string | null, reason: string };
/** A line of the delivery ledger: when it was written, its key, the session, and its cause. */
export type LedgerEntry = { at: number, key: string, session: string, cause: string };
/** A merged pull request: its repository, number, creation and merge times, and body. */
export type PullRequest = { repo: string, number: number, createdAt: string, mergedAt: string, body: string };
/** a declared tracker (#4080): the key is `""` for the project's own, `agent-org` for the second */
export type TrackerRef = { key: string, repo: string };
/**
 * a row of the project's own tracker is its bare number (every record written so far); a row of a keyed tracker is `key#n`
 */
export type RowRef = number | string;
/** A session instance, the rows it claimed, and when it was spawned and ended. */
export type Instance = { session: string, rows: RowRef[], spawnedAt: number | null, endedAt: number | null };

/** A row that merged, with the times its pull requests opened and merged. */
export type MergedRow = { row: number, key?: string, repo: string, firstOpenedAt: number, lastOpenedAt: number, mergedAt: number, pulls: number[] };
/** A wake with the cause it was typed with, when it was typed, and its session. */
export type SessionWake = Wake & { cause: string, typedAt: number, session: string };
/**
 * a declared tracker whose claim records could not be read, and why: its rows fall back to "from the instance's start"
 */
export type UnreadClaims = { tracker: string, reason: string };
/** The wakes read on one merged row, and what they were: counts, bytes, causes, and whether the row could be measured. */
export type RowReading = { row: number, key?: string, repo: string, measured: boolean, unmeasured?: string, wakes: number, workerWakes: number, reviewerWakes: number, afterOpened: number, afterMerged: number, stale: number, bytes: number, causes: Record<string, number>, mergedAt: number };
