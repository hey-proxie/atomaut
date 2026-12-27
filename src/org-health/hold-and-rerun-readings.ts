export const APPROVED_REQUIRED_FLAG = "health.approvedRequired";
/** How long an approved pull request may stay held at `REVIEW_REQUIRED` before it is a finding. */
export const APPROVED_REQUIRED_MINUTES = 10;
/** The class is not in `SIGNALS`, because an order of an unregistered class falls to the suppression table's default, which pages. */
export const APPROVED_REQUIRED_SIGNAL = "approved-pr-review-required";

/**
 * The signals every machinery change may name. `Health-signals:` is checked against this list, so a signal the gate does not record cannot be promised. A signal the tick could not read is `null`, which is not zero and is never counted as clean.
 */
export const MACHINERY_SIGNALS = Object.freeze({
  CLAIMS_REFUSED: "claims-refused",
  BLIND_TICKS: "blind-ticks",
  WAKES_HELD: "wakes-held",
  APPROVED_UNQUEUED: "approved-unqueued",
  INCIDENTS_NOT_REAL: "incidents-not-real",
  RATE_LIMIT_REFUSALS: "rate-limit-refusals",
  RELEASE_FAILURES: "release-failures",
  OWNERLESS_PR_UNREACHED: "ownerless-pr-unreached",
  EJECTED_NETWORK_NOT_REQUEUED: "ejected-network-not-requeued",
  GH_AUTHOR_FALLBACK: "gh-author-fallback",
  VERDICT_WRITTEN_UNDELIVERED: "verdict-written-undelivered",
  CONFLICTING_PR_WORKER_IDLE: "conflicting-pr-worker-idle",
  SESSION_PR_CLASSED_OUTSIDE: "session-pr-classed-outside",
  BOARD_TRUTH: "board-disagrees-with-reality",
});
