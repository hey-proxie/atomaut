/**
 * The shapes the wakes reading passes between its readers, its placement and its report: a transcript and its wakes, a ledger line, a merged pull request, a row
 * and its reading. Every type the wakes tool exports is declared here or in the module it names, and the tool re-exports them.
 */
export type Wake = { at: number, bytes: number, session: string | null };
export type Transcript = { ok: true, file: string, session: string | null, wakes: Wake[], compactions: number } | { ok: false, file: string, session: string | null, reason: string };
export type LedgerEntry = { at: number, key: string, session: string, cause: string };
export type PullRequest = { repo: string, number: number, createdAt: string, mergedAt: string, body: string };
/** a declared tracker (#4080): the key is `""` for the project's own, `agent-org` for the second */
export type TrackerRef = { key: string, repo: string };
/**
 * a row of the project's own tracker is its bare number (every record written so far); a row of a keyed tracker is `key#n`
 */
export type RowRef = number | string;
export type Instance = { session: string, rows: RowRef[], spawnedAt: number | null, endedAt: number | null };

export type MergedRow = { row: number, key?: string, repo: string, firstOpenedAt: number, lastOpenedAt: number, mergedAt: number, pulls: number[] };
export type SessionWake = Wake & { cause: string, typedAt: number, session: string };
/**
 * a declared tracker whose claim records could not be read, and why: its rows fall back to "from the instance's start"
 */
export type UnreadClaims = { tracker: string, reason: string };
export type RowReading = { row: number, key?: string, repo: string, measured: boolean, unmeasured?: string, wakes: number, workerWakes: number, reviewerWakes: number, afterOpened: number, afterMerged: number, stale: number, bytes: number, causes: Record<string, number>, mergedAt: number };
