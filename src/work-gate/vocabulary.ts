export { CHAIRMAN_LOGINS } from "../review/review-trust.ts";
export { REVIEWER_REGISTRY_FILE } from "../ticket-mode/reviewer-gate/reviewer-invocation.ts";
export { scopesOf } from "../ticket-mode/reviewer-gate/repository-scopes.ts";
export type { ScopeRepository, Scope } from "../ticket-mode/reviewer-gate/repository-scopes.types.ts";
export { LAUNCH_PLACEHOLDER } from "../ticket-mode/seat-prompt/launch-placeholder.ts";
export { REVIEWER_STATE_DIR } from "../ticket-mode/seat-prompt/reenqueue-state.ts";
/** `ArmingPort` now lives in vocabulary.types.ts; this module still exports it for the tests that import it from here. */

/**
 * LABELS THAT ROUTE WORK RATHER THAN STOPPING IT -- the distinction this file did not draw.
 *
 * `fleet-gated`'s own definition on GitHub is "Acceptance needs the fleet or the lab; ORCHESTRATOR RUNS
 * IT". It is a routing label. `NOT_PICKABLE` above is right that it is not available capacity FOR THE
 * ENGINEER POOL -- that work serialises behind physical hardware -- but the list was read as a property
 * of the ROW, so the label also hid the row from the one session it routes the row TO.
 *
 * MEASURED 2026-09-19, with the fleet 10/10 ready, consistent, zero recoveries: `orchestrator` idle,
 * seven `lane:orchestrator` rows open, and ZERO of them visible to `lane-backlog-unpromoted` because
 * every one carried a label in `NOT_PICKABLE`. Twelve `fleet-gated` rows in total, waiting on a fleet
 * that was fully available, and no cause in this file could say so.
 *
 * THE DEADLOCK THAT MAKES IT SELF-SUSTAINING: #914 -- "a nightly fleet capture batch for every
 * fleet-gated row on the milestone" -- is ITSELF `fleet-gated`. The row that would automate draining the
 * pile is hidden by the same rule that hides the pile.
 *
 * A VALUE IS NOW A POOL, NOT A NAME -- #1828, ceo's ruling on #1817 (2026-09-21): "`fleet-gated` routes
 * to a pool of two for now: `orchestrator` and `worker-capture`. Not wider." Every reader of this map
 * (`ownerOf`, `laneBacklogOrders`, `decide`'s pool-count math) must treat the value as a list of names,
 * never assume it is exactly one -- that assumption is what would have silently dropped the second name
 * or thrown reading past index 0.
 *
 * THE POOL IS ONE NAME AGAIN -- #2506, the pool half of the standing-engineer retirement (`ceo`'s ruling on
 * #2470, "The pool, decided"). `worker-capture` is retired, so no generic engineer may claim a `fleet-gated`
 * `lane:orchestrator` row (`laneReason` refuses it) and fleet-gated throughput is `orchestrator`'s own turn
 * rate until `orchestrator` shows a generic engineer's `lab:job` dispatch cannot collide with another capture;
 * the exception then attaches to a ROW, not to a name. The value stays a LIST on purpose: every reader above
 * still treats it as one.
 */
export const ROUTED_TO = Object.freeze({ "fleet-gated": Object.freeze(["orchestrator"]) });

export const labelsOf = (x: any): string[] => (x?.labels ?? []).map((label: any) => String(label?.name ?? label));

/** The label the chairman puts on a row he wants picked up NEXT. Nothing but a label by `CHAIRMAN_LOGINS` makes a row one (#4524). */
export const CHAIRMAN_PRIORITY_LABEL = "priority:chairman";
