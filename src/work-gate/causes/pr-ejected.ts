export { readReenqueueState } from "../../ticket-mode/seat-prompt/reenqueue-state.ts";

/**
 * The machinery flag that lets the gate re-arm an ejection that is not the pull request's own. It is off by default, in `machinery-canary.json`.
 */
export const REENQUEUE_EJECTED_FLAG = "queue.reenqueueEjected";

/**
 * The machinery flag that lets the gate re-arm an ejection whose failure was a network error in an install step. It is off by default, in `machinery-canary.json`.
 */
export const REENQUEUE_INFRA_FLAG = "queue.reenqueueInfra";
