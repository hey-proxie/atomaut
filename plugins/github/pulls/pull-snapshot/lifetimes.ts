import { SWEEP_MS } from "../../calls/call-counter.ts";

/**
 * How long a repository's list is kept, in ms, where no event of the repository has arrived lately: the list is then the only way a change is seen. At 40 open pull requests (4 pages of 6 points) this is 1,440 points an hour, under half of the allowance (HEY-692).
 */
export const SNAPSHOT_TTL_MS = 2 * SWEEP_MS;

/** How long the list is kept, in ms, while events of the repository arrive: each names the pull request to read alone, so the list is only the safety net (HEY-692). */
export const EVENT_FED_TTL_MS = 5 * 60_000;

/** How long after an event of a repository its events are still taken to arrive, in ms. */
export const EVENT_HEARD_MS = 30 * 60_000;

/** How long the list is kept, in ms, while the allowance is low or the list and events have spent their share of the hour (HEY-692). */
export const LOW_ALLOWANCE_TTL_MS = 15 * 60_000;

/**
 * How long a repository that could not be read is not asked again, in ms. An outage must not multiply the calls, so such a repository is never read pull request by pull request instead.
 */
export const FAILURE_TTL_MS = 10_000;

/** How long after it was read a repository's snapshot is still served while the repository cannot be read, in ms: a hiccup of GitHub must not stop every reader of the board, and a repository that stays unreadable is null after this. */
export const STALE_TTL_MS = SNAPSHOT_TTL_MS + 2 * SWEEP_MS;

/**
 * How long a pull request that is no longer open is remembered as read, in ms. A blocker that merged costs one read, not one a sweep.
 */
export const TERMINAL_TTL_MS = 10 * 60_000;
