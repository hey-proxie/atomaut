// @ts-check
/** The names an outcome file's contract is written in: its kinds, and the fields each kind may carry. */

/** Every kind a worker's outcome file may name: the run kinds' outcomes, and the publish and new-ticket runs' own (A11-118). */
export const OUTCOME_KINDS = ["ready-pr", "draft-pr", "done", "checked", "wrong-repo", "needs-human", "working", "planned", "reviewed", "published", "drafted"] as const;

/** One kind a worker's outcome file may name. */
export type OutcomeKind = (typeof OUTCOME_KINDS)[number];

/** The field every kind may carry beside its own: the plan step the worker is on (A11-219). */
export const STEP_KEY = "currentStep";

/**
 * The fields the BOARD writes into a finished run's file beside what the worker wrote (HEY-171): the pull requests that merged, each with its address, the commit that merged it and when (ISO), and the pull requests closed unmerged, each with its address and when.
 * The worker never writes them, the kind is never changed by them, and every kind may carry them, so a file the board rewrote reads as exact.
 */
export const BOARD_KEYS = ["merged", "closed"] as const;

/** The fields a pull request outcome's contract names, and the one a near miss may carry instead of `prs`. */
export const PULL_KEYS = ["prs", "reason", "partial", STEP_KEY, ...BOARD_KEYS];

/** The fields a reason-bearing outcome's contract names: its reason, and the edit a kind may carry. */
export const REASON_KEYS = ["reason", "edit", "escalation", "holdsMerge", STEP_KEY, ...BOARD_KEYS];

/** The fields a `checked` outcome's contract names: those of a reason-bearing one, and whether the ticket is finished (HEY-273). */
export const CHECKED_KEYS = [...REASON_KEYS, "finished", "left", "who", "onlyAfterMerge"];

/** The fields a `working` outcome's contract names beside its reason: what it waits on (a job, or the events the board reads) and the time it expects to be woken by (A11-236, A11-245). */
export const WORKING_KEYS = ["reason", "waitingOn", "until", STEP_KEY, ...BOARD_KEYS];

/** The kinds that may carry a proposed edit (A11-91): the three in which the worker has read its ticket closely. */
export const EDIT_KINDS: ReadonlySet<string> = new Set(["done", "checked", "needs-human"]);
