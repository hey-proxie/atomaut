/**
 * agent-org#1667: A SAME-REPOSITORY PULL REQUEST WITH A `session:` LABEL IS NOT AN OUTSIDE ONE, AND THE GATE MUST SAY SO.
 *
 * `reviewTrustOf` classes a pull request OUTSIDE unless GitHub says it is from the repository AND its author is a declared identity. A
 * session's own pull request whose author is not declared (a worker opened it under an account the host does not list) is therefore OUTSIDE,
 * and `prs.ownerRouting` withholds every follow-up it has but the review's. Its not-convinced verdict then wakes nobody, though the session
 * carries the label and the rework is its own.
 *
 * Two readers, both read only while `reviews.outsideSessionPr` is ON (`SESSION_PR_OUTSIDE_FLAG`), OFF is every order and signal as it was:
 *   - `sessionPrVerdictWakes`: the pull requests whose verdict at the current head is a not-convinced one whose ONLY finding is that no CI
 *     Acceptance run is available. `withholdOutsideFollowUps` keeps that one order, addressed to the reader (`ownerOfPr`).
 *   - `sessionPrOutsideNow`: the classed-OUTSIDE pull requests, named, for the reading `session-pr-classed-outside` (`orgHealthReadings`), and for
 *     the canary, which counts each one that has been so classed for `SESSION_PR_OUTSIDE_MINUTES` (the clock is kept in the canary's memo).
 *
 * Pure: nothing here reads the host's state directory or reaches `gh`. The flag is read by the caller (`outsideSessionPrFlagOn`, in `tick.ts`).
 */

/** agent-org#1667: the machinery flag behind both readers. Its switch is `machinery:flag`; OFF (absent, unreadable or malformed) is every order and signal as it was. */
export const SESSION_PR_OUTSIDE_FLAG = "reviews.outsideSessionPr";
