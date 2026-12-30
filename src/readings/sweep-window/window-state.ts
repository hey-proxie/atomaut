/** A sweep's window as a function of two times and now: its CI box, its state, the minutes left, and the markers of the reports on its row. PURE. */
import type { Clock, SweepRow, SweepWindowState } from "../sweep-window.types.ts";

const MS_PER_MINUTE = 60_000;

/** The CI-fix box: minutes from the pull request opening to the release of the window. */
export const SWEEP_CI_BOX_MINUTES = 60;
/** How long after the claim a sweep may go without an open pull request before it is `stalled`. */
export const SWEEP_PR_OPEN_MINUTES = 15;
/** What the holder is told on an overrun. */
export const OVERRUN_ADVICE = "revert or split; do not hold the lock";

/** The markers that make each report ONE comment on the row, however many claims ask. */
export const STALLED_MARKER = "<!-- sweep-window: stalled -->";
export const OVERRUN_MARKER = "<!-- sweep-window: overrun -->";

/**
 * WHEN THE CI BOX STARTS: at the pull request opening, and for a sweep with none at the deadline for opening one. A sweep that never opens a pull request must not hold the lock
 * for ever, so its box runs from the moment its pull request was due.
 * @param clock the claim's time and the pull request's opening, when there is one
 * @param clock.claimedAt when the row was claimed
 * @param clock.prOpenedAt when its pull request opened, or null while none is open
 */
const boxStartOf = ({ claimedAt, prOpenedAt }: Pick<Clock, "claimedAt" | "prOpenedAt">): number => prOpenedAt ?? claimedAt + SWEEP_PR_OPEN_MINUTES * MS_PER_MINUTE;

export const stateOf = (sweep: SweepRow, now: number): SweepWindowState => sweepWindowState({ claimedAt: sweep.claimedAt, prOpenedAt: sweep.prOpenedAt, now });

/**
 * `overrun` once the box is spent (STRICTLY past {@link SWEEP_CI_BOX_MINUTES}: at 60 minutes the holder still has the box), `stalled` when no pull request is open
 * {@link SWEEP_PR_OPEN_MINUTES} after the claim, else `open`. `stalled` still FREEZES: only `overrun` releases. The state is pure: it reads nothing but `clock`.
 * @param clock the claim's time, the pull request's opening when there is one, and now
 */
export function sweepWindowState(clock: Clock): SweepWindowState {
  if (clock.now - boxStartOf(clock) > SWEEP_CI_BOX_MINUTES * MS_PER_MINUTE) return "overrun";
  if (clock.prOpenedAt === null && clock.now - clock.claimedAt >= SWEEP_PR_OPEN_MINUTES * MS_PER_MINUTE) return "stalled";
  return "open";
}

/**
 * Whole minutes until the box releases the window, rounded UP so a refusal never says 0 while it is still refusing; 0 once overrun.
 * @param clock the claim's time, the pull request's opening when there is one, and now
 */
export function sweepMinutesLeft(clock: Clock): number {
  return Math.max(0, Math.ceil((boxStartOf(clock) + SWEEP_CI_BOX_MINUTES * MS_PER_MINUTE - clock.now) / MS_PER_MINUTE));
}
