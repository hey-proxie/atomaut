export { CANARY_STATE_FILE } from "../ticket-mode/seat-prompt/canary-state.ts";

/**
 * agent-org#1168 (a11ign#928, "fix the class, not the three PRs"): THE THREE READINGS BEHIND `health.approvedDirty`, SHIPPED OFF. Each is a pure function of facts the caller read once, and
 * `orgHealthReadings` asks for them only when the switch is decided on, so OFF is NO reading and not a clear one.
 *
 * THE CLASSES ARE NOT IN `SIGNALS`: `work-gate/org-health-suppression.ts` declares every class an order can carry and its test pins `SIGNALS` to that table, a file outside this row's Region.
 * They are registered there in their own row before the switch is set. Until then an order of these classes falls to that table's default, which pages.
 */
export const APPROVED_DIRTY_FLAG = "health.approvedDirty";
/** How long an approved pull request may stay DIRTY with no push to its head before it is a finding (the row's figure). */
export const APPROVED_DIRTY_MINUTES = 30;
/** How many `hold:` labels one pull request may carry at once before the reading names it (a judgment; the chairman's figure is not in the row). */
export const HOLDS_PER_PR = 3;
export const APPROVED_DIRTY_SIGNAL = "approved-pr-dirty";
export const HOLDS_PER_PR_SIGNAL = "holds-per-pr";
export const SAME_WAY_RERUN_SIGNAL = "rerun-failed-the-same-way";
