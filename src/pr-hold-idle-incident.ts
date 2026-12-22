/**
 * Split out of `src/pr-hold-state.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: IDLE_HOLD_CLASS, IdleHoldIncident, PullRequestRef, armabilityOf. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { HOLD_PREFIX, holdersOf } from "./hold-label.ts";

/** The class a hold on a row nobody is working is recorded under (chairman, 2026-10-09, #4661). */
export const IDLE_HOLD_CLASS = "hold-on-idle-row";

/** A pull request that closes the target: `repo` is `owner/repo`. */
export type PullRequestRef = { number: number, repo: string };

/** A hold already in force on a target nobody is working. `key` is stable for one hold, so a detector that sees it twice files it once. */
export type IdleHoldIncident = { class: typeof IDLE_HOLD_CLASS, key: string, pr: PullRequestRef, target: string, minutes: number, reason: string };

/**
 * May anything ARM this PR? One answer for the sweep and for the per-PR job.
 *
 * `reason` NAMES THE RULING, NOT THE STATE, when one was recorded. "Held" sends a reader to the label;
 * "held by ceo's ruling of 09:05Z — the guard keys on the field name, not the path" sends them to the
 * thing they must do. Two different faults must not print the same word, and two different REASONS for
 * one state must not either.
 *
 * @returns
 */
export function armabilityOf({ labels, holdReason = null }: { labels: string[]; holdReason?: string | null; }): { arm: boolean; reason: string; } {
  const holders = holdersOf(labels);
  if (holders.length === 0) return { arm: true, reason: "not held" };
  return {
    arm: false,
    reason: holdReason
      ? `held by ${holders.join(", ")}: ${holdReason}`
      : `held by ${holders.join(", ")} -- on a PR the \`${HOLD_PREFIX}\` label IS the hold (#266), and no `
        + "reason was recorded with it. A hold whose reason nobody wrote down is one the next person "
        + "carrying this PR current will drop in good faith",
  };
}
