/** The durations, counts, file names and pane needles the claim-stall readings compare against, each with the measurement or ruling that chose it. */

export const MINUTE_MS = 60_000;

/**
 * The cause a nudge and a release both carry. One cause: the answer is an ACTION, never a question. THE ORDERS BELOW SPELL IT
 * AS A LITERAL, not through this constant, because `worker-profile.test.ts` finds the causes the gate emits by scanning for
 * `cause: "<name>"` -- and a test pins that the two spellings are the same string.
 */
export const CLAIM_STALLED = "claim-stalled";

/**
 * THE CAUSES THAT REPEAT AN ORDER TO A WORKER ON ITS OWN CLAIM (#4070, #4055 move 2): each is a "go back to your work" order, and each costs a
 * full-context turn. The count of these per claim is what {@link MAX_CONTINUATIONS} caps. Spelled as strings, not read from the gate, for the
 * reason {@link CLAIM_STALLED} gives.
 */
export const CONTINUATION_CAUSES = Object.freeze([CLAIM_STALLED, "pr-checks-failing", "pr-review-blocked", "answer-label-unexplained"]);

/**
 * THE nTH GATE ORDER TO ONE CLAIM GOES TO `orchestrator`, NOT TO THE WORKER AGAIN: three, the report's "two or three" at its upper end. A worker
 * sent the same kind of reminder twice and still not moving is not helped by a third copy of it; someone who can see why must. The row takes the
 * report's upper figure because the A/B cannot tell a cap that is too tight from a worker that needed the order, and escalating earlier would
 * hide the second. A reading to change it from is the A/B's own (continuations per claim, median and p90), not an opinion.
 */
export const MAX_CONTINUATIONS = 3;

/**
 * N: how long a claim may sit with nothing moving before it is nudged, and how long after the nudge before it is
 * released. ONE FIGURE FOR BOTH, because the second reading is the same question asked again.
 *
 * MEASURED, NOT CHOSEN (2026-09-25, read from GitHub by `worker-capture`; the method is in the pull request that
 * shipped this, and the numbers below are a reading at a moment, so re-derive before quoting):
 *   POPULATION  297 rows that LANDED (closed by a merged pull request) and carry a claim record before that PR, claimed
 *               2026-09-18T23:58Z .. 2026-09-25T13:43Z. From `gh api graphql` `pullRequests(states: MERGED)` over the newest
 *               400 (`closingIssuesReferences` or a `Closes #n` in the body) and `gh issue list --state closed --limit 700`.
 *   THE GAP     for each row, the LONGEST interval between consecutive events from the claim to the PR's creation, the
 *               events being the claim record, a commit (`committedDate`), a row comment by the account that wrote the claim
 *               record, and the PR itself. A worktree file's mtime is not retained after a merge, so it is NOT in this
 *               history: it can only SHORTEN a gap, which makes 120 minutes from these four the conservative figure (the
 *               nudge fires later, never earlier).
 *   RESULT      p50 9 min, p75 15, p90 26, p95 48 min. The largest gap on an ordinary row is 51 minutes; then NOTHING until
 *               264, and 13 rows above it (264 .. 962 minutes). 120 minutes sits at the 95.6th percentile: 284 of 297 rows
 *               at or below it. Ten of the thirteen above it are rows `ceo`'s 2026-09-25 ruling on the stalled sweep names as
 *               built, unpushed and idle (nine) or is the row that started it (#2407); the other three (#2181, #2223, #2451) were
 *               not examined.
 * WHAT THIS DOES NOT PROVE: that 120 is right for a slower regime. The population is one week of a fast one, and it is
 * rows that LANDED, so a row that stalled and was released never appears in it.
 */
export const STALL_INTERVAL_MS = 120 * MINUTE_MS;

/**
 * HOW LONG A NUDGE MAY GO UNDELIVERED before the claim is released anyway: twice N, counted from the nudge. A release is on the SECOND reading,
 * and the second reading is only fair to a holder that was TOLD: the nudge is offered every tick until the wake ledger records it delivered, and
 * the grace runs from THAT delivery (`claimReading`). A holder that is never wakeable -- `working` for hours, out of allowance, or gone -- would
 * otherwise hold the row for ever, so after this long the claim is released without the nudge having reached it; the work is kept either way.
 */
export const STALL_UNTOLD_RELEASE_MS = 2 * STALL_INTERVAL_MS;

/**
 * How long a claimed row's session must be ABSENT FROM A COMPLETE herdr LISTING before it is read as GONE, not merely
 * quiet (#2747). CHOSEN, NOT MEASURED: a genuinely closed workspace never reappears, so a wait costs only the false
 * case -- a listing that "dropped only some workspaces and happened to keep both [standing] panes"
 * ({@link listingIsComplete}'s own caveat, taken from #2465's measured shape of that exact failure). Ten minutes is a
 * handful of ticks (a tick is about two minutes), so ANY reappearance clears it before it matures, and it is still
 * far short of {@link STALL_INTERVAL_MS} -- the point of #2747 is not waiting hours for a hand-run `row-claim decline`.
 */
export const GONE_CONFIRM_MS = 10 * MINUTE_MS;

/** The nudge memory, the kept-worktree records and the last restart acted on: beside the wake ledger. */
export const STALL_STATE_FILE = "claim-stalls.json";
export const KEPT_CLAIMS_FILE = "kept-claims.json";
