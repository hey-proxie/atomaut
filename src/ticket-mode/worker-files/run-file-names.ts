// @ts-check

/**
 * The names of the files a run leaves beside its outcome file for the board, its hooks and the stop hook, and of the planning folder and its files.
 */

/**
 * Beside the outcome file once a person answers a parked run or talks to a finished one: the time (ms) the outcome it parked on was final. The stop
 * hook judges an outcome written at or before it as no outcome, so the worker writes a new one. Nothing is moved (A11-152).
 */
export const STALE_OUTCOME_FILE = "outcome-stale-before";
/**
 * Beside the outcome file while a stop hook reads it: the time (ms) the stop began, written by the hook and removed when it ends. The board does not
 * move the outcome while it is fresh (A11-152).
 */
export const STOP_ACTIVE_FILE = "stop-active";
/** How long a `stop-active` file holds the board off: an older one is a hook that crashed, which the board does not wait for. */
export const STOP_ACTIVE_MS = 60_000;
export const BRIEF_FILE = "brief.md";
/** The stop hook's count of refused stops in a row, beside the outcome file. */
export const STOP_COUNT_FILE = "stop-refusals";
/**
 * Beside a planning run's outcome file: the pull requests its brief listed as needing a line in the plan's `## What the blockers found` section, per ticket (A11-207). The board writes it from the
 * same list as the brief, and the stop hook checks the plan against it before the planner ends. No worker may write it.
 */
export const FINDINGS_GIVEN_FILE = "findings-given.json";
/** In a finished ticket's folder: what it left unfixed and the reasons it shares with its siblings (HEY-656), the board's alone to write (`sibling-results/file.ts`). */
export const LEFTOVERS_FILE = "leftovers.json";
/**
 * Beside a planning run's outcome file: written by the stop hook when it asked the planner, once, to add the lines its plan missed (A11-207). Its presence ends the retry, and the settle step reads it to
 * say on the card that the retry was made. The board removes it when it prepares a run. No worker may write it.
 */
export const FINDINGS_RETRIED_FILE = "findings-retried.json";
/**
 * The time of the `working` outcome the stop hook last let a stop through on, beside the outcome file. A later stop on that same file is a turn
 * its background work woke and that ended without saying how the run stands, so the hook asks for a new outcome.
 */
export const WORKING_STOP_FILE = "working-stop";
/** Beside a run's outcome file: the files it gave up while it waits, or another run now holds (HEY-595), written by the board. The PreToolUse hook refuses a change to them. No worker may write it. */
export const RELEASED_FILE = "released-files.json";
/** The host file's `tickets.deny`, copied beside the outcome file, where the PreToolUse hook reads it. */
export const DENY_FILE = "deny.json";
/** The host file's `tickets.connectors`, copied beside the outcome file, where the PreToolUse hook reads it. */
export const CONNECTORS_FILE = "connectors.json";
/** The host's own programs a worker may not write (A11-84), copied beside the outcome file, where the PreToolUse hook reads it. */
export const PROTECTED_FILE = "protected-paths.json";
/** The folders no search may start at (HEY-482), copied beside the outcome file, where the PreToolUse hook reads it. */
export const SEARCH_ROOTS_FILE = "search-roots.json";

/**
 * Present beside the outcome file while the run is a REVIEW RUN, one a person started by approving its pull requests. It lets the PreToolUse
 * hook allow `gh pr ready`, which only that person's approval makes the worker's to run.
 */
export const REVIEW_FILE = "review-run";
/**
 * Present beside a PUBLISH RUN's outcome file, written by the board: the connector tool names it may call, as `{ "connectors": [...] }`. It lets
 * the PreToolUse hook allow the publisher plugin's skill and those connectors, which only a person's Publish makes a run's to use.
 */
export const PUBLISH_FILE = "publish-run";
/**
 * Present beside the outcome file of a NEW-TICKET run (A11-94), written by the board: it lets the PreToolUse hook allow the read-only connector tools
 * `tickets.connectors` names, and no other connector, since the run may only read the tracker and never create a ticket.
 */
export const WRITER_FILE = "writer-run";
/**
 * Present beside the outcome file of a TALK SESSION (A11-257), written by the board: a person has opened the run's terminal and is in it. The stop hook does not refuse the session's `needs-human` for naming no item of the
 * escalation list, because that outcome only says the agent waits for the person. No worker may write it.
 */
export const TALK_FILE = "talk-run";

/**
 * Present beside the outcome file of a grill run that is waiting for the person (A11-129), written by the board: the question its agent asked, as
 * `{ "question": "...", "at": <ms> }`. The stop hook writes it when the agent ends its turn with no outcome, and the board shows it on the run's card.
 */
export const WAITING_FILE = "waiting.json";
/**
 * Where a grill run's outcome file is moved once it is a question, so the board does not read the same outcome again after the person answers
 * (A11-129). Only the board writes it.
 */
export const ASKED_FILE = "asked.json";
/**
 * Present beside the outcome file of a run on a machine with `tickets.drafts: false`, written by the pool before the worker starts. It lets the
 * PreToolUse hook allow `gh pr create` without `--draft`, and the marking of the run's own pull requests ready: a worker on such a machine opens its pull request ready for review, whatever round it is on, and no machine that keeps drafts may.
 */
export const READY_FILE = "ready-run";
/**
 * The pull requests a run opened while it ran, one address a line, beside the outcome file (A11-358). Only the PostToolUse hook writes it, from the command that created one and printed its address: the board reads it so a pull
 * request a run opened in another repository is the run's, and watched, even when the run never ended on an outcome that lists it. It is also what lets a `drafts: false` run mark one of them ready by its address.
 */
export const OPENED_FILE = "opened-pulls.jsonl";
/**
 * The holds on purpose of a run's pull requests (HEY-561), one JSON line a change, beside the outcome file: `pr:open --hold` appends one, and the board appends one when the owner holds or releases. The newest line for an address counts. The hook reads
 * it to refuse the run marking a held pull request ready, and the board takes it into its own record of holds, so no worker may write it.
 */
export const HELD_PULLS_FILE = "held-pulls.jsonl";
/**
 * The skill the host file's `tickets.prReview` names, beside the outcome file as a JSON string, where the PreToolUse hook reads it. Absent when the
 * machine names none, and then the hook gates no push or pull request on a review (A11-86).
 */
export const PR_REVIEW_FILE = "pr-review.json";
/**
 * The hook's log of the pre-PR review gate, beside the outcome file: one line per event, `review` when the skill ran and `commit` when a commit
 * was made. A push or a pull request is refused unless its last line is `review`. Only the hook writes it, so no worker may (A11-86).
 */
export const PR_REVIEW_LOG_FILE = "pr-review-log";

/** The folder in the ticket's own directory that a planning run writes its plan's files in, for the board to attach. */
export const PLAN_DIR = "plan";
/** What a batch planning run leaves in a ticket's folder, in place of its plan, when only a person can settle the plan. */
export const QUESTION_FILE = "QUESTION.md";
/** A batch planning run's order: each ticket's repository, and the tickets of the batch it waits on (`batch-order.ts`). */
export const ORDER_FILE = "order.json";
