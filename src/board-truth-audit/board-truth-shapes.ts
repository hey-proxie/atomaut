
/**
 * The shapes of the board-truth audit: the facts it reads, the rows and findings it judges and writes, the names of its questions, and the windows that say when a row is judged.
 */



export const QUESTIONS = Object.freeze({
  EPIC_DONE: "epic-all-closed",
  CLOSER_MERGED: "closing-pr-merged",
  NO_CLAIMANT: "no-live-claimant",
  WAIT_TRUE: "wait-already-true",
  STATE_LABEL: "state-label",
  DUPLICATE: "duplicate-or-superseded",
  PARKED_BARE: "parked-without-condition",
  ROADMAP: "roadmap-value",
});

/**
 * It is kept out of `QUESTIONS` so a caller that does not read the children is not asked it: an `epicChildren` of `undefined` is that caller, and `null` is a read that failed.
 */
export const CHILD_QUESTIONS = Object.freeze({
  OUTCOME_CLOSED: "outcome-closed-by-non-build-row",
});

/**
 * A handoff written as a sentence moves nobody, so it is a finding unless its author filed a row or labelled `answer:<session>` within the grace.
 * These are kept out of `QUESTIONS` so a caller that does not hand in `proseEvidence` is not asked.
 */
export const PROSE_QUESTIONS = Object.freeze({
  HANDOFF: "handoff-in-prose",
  READING_FIELD: "reading-without-defect-row",
});

/**
 * A row its closing PR merged less than this ago is MERGING, not disagreeing: GitHub closes the row a second or so after the merge, so a tick that read in that gap would flag a merge already made.
 * Five minutes is longer than that gap and shorter than a tick pair, so a row a merge really failed to close is found by the second tick.
 */
export const MERGE_GRACE_MS = 5 * 60 * 1000;

export const NO_CODE_LEFT_LABEL = "no-code-left";

/** A claim record newer than this keeps a row claimed: the claim-stall's untold-release bound (4 h), pinned equal by the test. */
export const CLAIM_FRESH_MS = 240 * 60 * 1000;
/** Title words in common, over all words, at or above which two rows are the same row. */
export const DUPLICATE_SIMILARITY = 0.8;

export const DAY_MS = 24 * 60 * 60 * 1000;

/** The time an author has to turn a handoff sentence into a row or an `answer:` label; a comment younger than this is not judged yet. */
export const HANDOFF_GRACE_MS = 15 * 60 * 1000;

