/**
 * The exit codes. Candidates are reported rather than blocked, as in this repo's other audits.
 *   0  pushed branches were examined and none is a candidate
 *   1  candidates, named one a line
 *   2  a lookup failed, which is inconclusive and never a clean sweep over an unreadable board. With `--close`, also a write that failed before any pull request was commented on or closed.
 *   3  `--close` only: a pull request had already been commented on or closed when a later call failed. The error names every one closed.
 */
export const EXIT = { OK: 0, CANDIDATES: 1, CANNOT_ASK: 2, LANDED_THEN_FAILED: 3 };
