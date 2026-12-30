import { SWEEP_MS } from "../../calls/call-counter.ts";

/** How long a repository's snapshot is kept, in ms: one sweep. */
export const SNAPSHOT_TTL_MS = SWEEP_MS;

/**
 * How long a repository that could not be read is not asked again, in ms. An outage must not multiply the calls, so such a repository is never read pull request by pull request instead.
 */
export const FAILURE_TTL_MS = 10_000;

/** How long a repository's snapshot that has run out is still served while the repository cannot be read, in ms: a hiccup of GitHub must not stop every reader of the board, and a repository that stays unreadable is null after this. */
export const STALE_TTL_MS = 3 * SNAPSHOT_TTL_MS;

/**
 * How long a pull request that is no longer open is remembered as read, in ms. A blocker that merged costs one read, not one a sweep.
 */
export const TERMINAL_TTL_MS = 10 * 60_000;
