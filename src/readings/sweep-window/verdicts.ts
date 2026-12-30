/** THE FREEZE and THE FOLLOW-UP refusals, as verdicts over sweeps already read. PURE. */
import { claimedRegionOverlapReason } from "../../row-claim/overlap/file-overlap-rule.ts";
import { declaredRegionFiles } from "../../specs/region-paths.ts";
import type { SweepFilingReasonOptions, SweepFreezeOfOptions, SweepFreezeReasonOptions, SweepRow } from "../sweep-window.types.ts";
import { stateOf, SWEEP_CI_BOX_MINUTES, sweepMinutesLeft } from "./window-state.ts";

/**
 * The sweeps whose window still holds: `overrun` ones are released and are no one's competitor.
 * @param sweeps the claimed sweep rows
 * @param now the time to judge their windows at
 */
const holdingAt = (sweeps: SweepRow[], now: number): SweepRow[] => sweeps.filter((sweep) => stateOf(sweep, now) !== "overrun");
const doesShareAFile = (mine: string[], sweep: SweepRow): boolean => claimedRegionOverlapReason(mine, [{ number: sweep.number, files: sweep.files }]) !== null;
export const unread = (then: string): string => `the sweeps already claimed could not be read, so this ${then} cannot be compared with their windows. INCONCLUSIVE, not clear -- retry.`;

/**
 * The freeze over sweeps ALREADY READ -- `null` is a failed read and refuses as INCONCLUSIVE. What `check` asks, and the claim after its row writes: one verdict for both, so the prediction is the refusal.
 * @param options the claim's files, number, the sweeps read and the clock
 * @param options.myFiles the files the claim touches
 * @param options.issueNumber the number of the row being claimed
 * @param options.sweeps the claimed sweep rows, or null when they could not be read
 * @param options.now the time to judge the windows at, in ms, the current time when omitted
 */
export function sweepFreezeOf({ myFiles, issueNumber, sweeps, now = Date.now() }: SweepFreezeOfOptions): string | null {
  if (myFiles.length === 0) return null;
  return sweeps === null ? unread("row's Region") : sweepFreezeReason({ myFiles, issueNumber, sweeps, now });
}

/**
 * THE FREEZE, as a verdict over what was read: the refusal naming the sweep row and the minutes left, or `null`. An overrun sweep is skipped (released by construction). A sweep
 * asking for itself is skipped, and when the asker is ITSELF a sweep it yields only to a LOWER number -- two sweeps over one file would otherwise refuse each other for ever, the
 * same rule as `claimedRegionsVerdict`'s.
 * @param options the claim's files, number, the sweeps read and the clock
 * @param options.myFiles the files the claim touches
 * @param options.issueNumber the number of the row being claimed
 * @param options.sweeps the claimed sweep rows
 * @param options.now the time to judge the windows at, in ms
 */
export function sweepFreezeReason({ myFiles, issueNumber, sweeps, now }: SweepFreezeReasonOptions): string | null {
  const askerIsSweep = sweeps.some((sweep) => sweep.number === issueNumber);
  const holder = holdingAt(sweeps, now).find((sweep) => sweep.number !== issueNumber && !(askerIsSweep && sweep.number > issueNumber) && doesShareAFile(myFiles, sweep));
  if (holder === undefined) return null;
  const left = sweepMinutesLeft({ claimedAt: holder.claimedAt, prOpenedAt: holder.prOpenedAt, now });
  return `overlaps the Region of #${holder.number}, a declared SWEEP (a \`Sweep:\` row) whose freeze window is ${stateOf(holder, now)} with ${left} minute${left === 1 ? "" : "s"} left `
    + `before its ${SWEEP_CI_BOX_MINUTES}-minute CI box releases it. While a sweep is claimed nothing new enters its area: in-flight pull requests there merge or stand down, and this row `
    + `waits until #${holder.number} merges or its window runs out (the gate offers it again by itself).`;
}

/**
 * FOLLOW-UPS ARE FILED ONLY AFTER THE MERGE: the refusal for a session holding a claimed sweep that files a row whose Region overlaps the sweep's, naming the sweep row, or `null`.
 * An `overrun` sweep no longer binds its holder -- "revert or split" needs rows filed -- and a row elsewhere in the tree is no follow-up of the sweep.
 * @param options the session, body, sweeps and clock of the filing
 * @param options.session the session filing the row
 * @param options.body the row's body, which names its Region
 * @param options.sweeps the claimed sweep rows
 * @param options.now the time to judge the windows at, in ms
 */
export function sweepFilingReason({ session, body, sweeps, now }: SweepFilingReasonOptions): string | null {
  const filing = declaredRegionFiles(body) ?? [];
  const held = holdingAt(sweeps, now).find((sweep) => sweep.session === session && doesShareAFile(filing, sweep));
  if (held === undefined) return null;
  return `row-file: REFUSING to file -- ${session} holds #${held.number}, a claimed SWEEP, and this row's Region overlaps the sweep's. Follow-ups are filed only after the merge `
    + `(lock-gridlock, #4437): file this row once #${held.number} has merged, or if its window overruns (${SWEEP_CI_BOX_MINUTES} minutes from its pull request opening, `
    + `${sweepMinutesLeft({ claimedAt: held.claimedAt, prOpenedAt: held.prOpenedAt, now })} left). Nothing was filed.`;
}
