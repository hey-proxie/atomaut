// @ts-check
/**
 * What follows the merged partial pull requests of a run (HEY-106): the step that remains, or why nothing is queued.
 */
import { settledByPulls } from "../../pull-requests/pull-settled.ts";
import { pullsOf, RESULT_KINDS, type ViewEntry } from "../../view-types-and-filters.ts";
import { isParked } from "../../waits/crashed-blockers.ts";
import type { AfterMerge, BeyondPlanFacts, FinishedStepFacts, MergedDeclaration, PlanStep, RecordedStep } from "../plan-steps.types.ts";
import { finishedStepOf, isNamingImpossibleStep, planSizeOf, rangeCounting, repeatingStepOf, STEP_WORDS, stepNamed, stepNumberNamed } from "./declaration.ts";

/** Every pull request the run `entry` has merged of its loop, each once (HEY-301): the ones earlier passes or earlier parts of its step (HEY-353) merged, when the board queued it as a pass or a further part, then its own. Any other run has only its own. PURE. */
export function loopPullsOf(entry: ViewEntry): string[] {
  const isLoop = entry.continues?.part !== undefined || repeatingStepOf(entry.continues?.remains ?? "") !== null;
  const earlier = isLoop ? (entry.continues?.prs ?? []) : [];
  return [...new Set([...earlier, ...mergedUrlsOf(entry)])];
}

/**
 * The step of the plan that remains for `entry` (HEY-106), or null when none does: for a finished run whose partial pull requests merged ({@link afterMergeOf}), the step after the highest one the plan's record or the declaration shows as done. That is the
 * step the board queues itself, and also the step a stall leaves behind, when the declaration is not past the record (`Step 1 is not after step 4`) and the plan has steps after the record's last. It is none when the step finished is the plan's last or past
 * it, when the declaration names no step the board can count, for a plan with no numbered steps, and for a pass of a repeating step, which no merge finishes: no numbered step is left to queue. PURE.
 */
export function remainingStepOf(entry: ViewEntry): PlanStep | null {
  const { partial, steps = [] } = entry;
  const after = afterMergeOf(entry);
  if (after !== null && "again" in after) return after.again;
  if (partial === undefined || !canLeaveStep(after)) return null;
  return stepAfterDeclaration(partial, steps, entry.planSteps);
}

/**
 * The step of the plan that remains after a merged partial declaration `partial`, given the plan's record `steps` and the number of numbered steps its file has (`planSteps`): the step after the highest one the record or the declaration shows as done,
 * or null when that is the plan's last or past it, or the declaration names an impossible step. It reads no gate on the run: {@link remainingStepOf} adds the board's, and a person's Queue reads none (HEY-225). PURE.
 */
export function stepAfterDeclaration(partial: string, steps: readonly PlanStep[], planSteps: number | undefined): PlanStep | null {
  if (isNamingImpossibleStep(partial) || repeatingStepOf(partial) !== null) return null;
  const last = Math.max(0, ...steps.map(({ step }) => step));
  const highest = Math.max(last, finishedStepOf(partial) ?? last + 1);
  const size = planSizeOf(partial, steps, planSteps);
  return highest < size ? { step: highest + 1, of: size } : null;
}

/** Whether what follows a merge, `after`, can leave a step of the plan to queue: it is a merged partial pull request's, and not a pass of a repeating step. PURE. */
const canLeaveStep = (after: AfterMerge | null): boolean => after !== null && !("repeats" in after);

/** The sentence the card shows when the merged partial pull requests of `entry` queue nothing ({@link afterMergeOf}), or null when they queue the next step or `entry` is no such run. PURE. */
export function stalledAfterMerge(entry: ViewEntry): string | null {
  const after = afterMergeOf(entry);
  return after !== null && "stalled" in after ? after.stalled : null;
}

/** The line the card shows when the merged pull requests of `entry` were a pass of a repeating step, or null when they were not or `entry` is no such run. PURE. */
export function repeatedAfterMerge(entry: ViewEntry): string | null {
  const after = afterMergeOf(entry);
  if (after === null || !("repeats" in after)) return null;
  const { pass, step } = after.repeats;
  const next = isAwaitingNextPass(entry) ? "the board queues the next pass" : `nothing queued, and the plan stays on step ${step}`;
  return `step ${step} repeats: pass ${pass} merged; ${next}`;
}

/**
 * Whether `entry` is a finished run between passes of a repeating step (HEY-140): its pull requests merged, and the run is still live, which is that its worker handed nothing back (its outcome is a pull request result, the board has
 * not handed it to a person, and it is not parked on a question). Such a run waits: no person is asked. PURE.
 */
export function isAwaitingNextPass(entry: ViewEntry): boolean {
  const { partial, outcome, handedBack } = entry;
  if (partial === undefined || repeatingStepOf(partial) === null) return false;
  return isMergedBeforeDone(entry) && handedBack === undefined && !isParked(entry) && RESULT_KINDS.has(outcome?.kind ?? "");
}

/**
 * What follows the merged partial pull requests of `entry` (HEY-106), or null when `entry` is no such run ({@link hasMergedPartial}). The record of the step the declaration finished is left out of what is read as already merged
 * when that step is the one merging ({@link recordedBefore}): a round on its pull request carried the record along while the step above it waited. A part whose run merged no pull request of its own stalls ({@link hasNewMergedPull}). PURE.
 */
export function afterMergeOf(entry: ViewEntry): AfterMerge | null {
  const { partial, steps = [] } = entry;
  if (partial === undefined || !hasMergedPartial(entry)) return null;
  const after = afterDeclaredMerge({ partial, part: mergedPartOf(entry) }, recordedBefore(partial, steps, mergedUrlsOf(entry)), steps.at(-1)?.of ?? entry.planSteps);
  return "again" in after && !hasNewMergedPull(entry) ? { stalled: noNewPartWords(partial, after.again) } : after;
}

/** The sentence the card shows when a run that declared `partial` merged no new pull request of its part, of the step numbered `step`. PURE. */
const noNewPartWords = (partial: string, { step }: PlanStep): string => `Partial merged: ${partial}. No new pull request of step ${step} merged, so nothing was queued: queue it to start what remains`;

/** Whether a merged pull request of `entry` is none of those the earlier runs it continues merged: without one, queuing a part's step again would repeat it for ever. PURE. */
const hasNewMergedPull = (entry: ViewEntry): boolean => mergedUrlsOf(entry).some((url) => !(entry.continues?.prs ?? []).includes(url));

/** The step a run's merged pull requests were only a part of (HEY-353), as `declared` holds it from their `Part-of:` lines, or undefined when they declared none. PURE. */
export const mergedPartOf = ({ declared }: Pick<ViewEntry, "declared">): PlanStep | undefined => (declared?.kind === "partial" ? declared.partOf : undefined);

/** Whether `entry` is a finished run whose pull requests all merged or closed with one merged, and whose ticket the tracker is not done with. PURE. */
const isMergedBeforeDone = (entry: ViewEntry): boolean => entry.phase === "finished" && !isTrackerDone(entry) && settledByPulls(entry) === "completed";

/** Whether `entry` is such a run ({@link isMergedBeforeDone}) whose merged bodies were read (`declared`, A11-181). PURE. */
const hasMergedPartial = (entry: ViewEntry): boolean => entry.declared !== undefined && isMergedBeforeDone(entry);

/** Whether the tracker is done with the ticket of `entry`: completed, canceled or a duplicate. */
const isTrackerDone = (entry: ViewEntry): boolean => ["completed", "canceled", "duplicate"].includes(entry.trackerState ?? "");

/** The web address of each pull request of `entry`'s run that merged. PURE. */
export const mergedUrlsOf = (entry: ViewEntry): string[] => pullsOf(entry).map(({ url }) => url).filter((url) => entry.pullStates?.[url] === "merged");

/** The records of `steps` less the one of the step `partial` declares, when that is the step merging on `mergedPrs` ({@link isStepMerging}), which is not a step before it. PURE. */
export function recordedBefore(partial: string, steps: readonly RecordedStep[], mergedPrs: readonly string[]): readonly RecordedStep[] {
  const declared = finishedStepOf(partial);
  return declared === null ? steps : steps.filter((recorded) => !isStepMerging(recorded, declared, mergedPrs));
}

/**
 * Whether `recorded` is the step `step` itself merging, not a step before it (HEY-106): its number is `step`, and it is still `open` (a step recorded when the step above was stacked on its pull request, A11-557) or it was recorded for one of
 * the pull requests that have merged, `mergedPrs`. A round on that pull request carries the record along while it waits, so the merge finds its own step already in the record. PURE.
 */
export const isStepMerging = (recorded: RecordedStep, step: number, mergedPrs: readonly string[]): boolean =>
  recorded.step === step && (recorded.open === true || (recorded.prs ?? []).some((url) => mergedPrs.includes(url)));

/**
 * What follows merged pull requests that declared `declaration` (HEY-353): `again` for a part of the step after the last recorded one ({@link isPartOfNextStep}), and otherwise what {@link afterPartialMerge} says of its words, as if they named no part. PURE.
 * @param declaration what the merged pull requests declared
 * @param declaration.partial the words of their `Partial:` line
 * @param declaration.part the step their `Part-of:` line names, when they have one
 * @param merged the steps already merged on the run, in order
 * @param planSteps the number of numbered steps the plan file has, or undefined while it has not been counted
 */
export function afterDeclaredMerge({ partial, part }: MergedDeclaration, merged: readonly PlanStep[], planSteps?: number): AfterMerge {
  return part !== undefined && isPartOfNextStep(partial, merged, part) ? { again: part } : afterPartialMerge(partial, merged, planSteps);
}

/**
 * What follows a partial pull request that merged, given its `partial` declaration, the steps already merged on this ticket's run and the number of numbered steps the plan file
 * has (`planSteps`, undefined while it has not been counted). The next step is queued only when the step finished is below the plan's size and past every step already recorded.
 * A declaration `step N of M` finishes step N of M. Otherwise the board counts (A11-173): the step finished is the first `step <N> of` the declaration names, or else the first after the
 * last recorded; the plan's size is the record's `of`, or else `planSteps`. Anything else is `stalled`, with the sentence the card shows. A pass of a repeating step
 * ({@link repeatingStepOf}) is `repeats`, whatever the record holds. PURE.
 * A declaration that moves no step forward stalls for a person, so a worker cannot loop the queue; a merged part of a step is queued again by {@link afterDeclaredMerge}, ahead of this. A plan with no numbered steps queues nothing, since queuing again would run finished work again.
 * A step past the plan's own size, such as `step 3 of 2`, is a mistake for a person, not a step to count past.
 * @param partial the declaration the merged pull request made
 * @param merged the steps already merged on the run, in order
 * @param planSteps the number of numbered steps the plan file has, or undefined while it has not been counted
 */
export function afterPartialMerge(partial: string, merged: readonly PlanStep[], planSteps?: number): AfterMerge {
  const repeats = repeatingStepOf(partial);
  if (repeats !== null) return { repeats };
  const said = `Partial merged: ${partial}.`;
  if (stepNamed(partial) === null && STEP_WORDS.test(partial)) return { stalled: `${said} It names no step, so nothing was queued: queue it to start what remains` };
  const last = Math.max(0, ...merged.map(({ step }) => step));
  return afterStepFinished({ partial, said, last, size: planSizeOf(partial, merged, planSteps), planSteps });
}

const afterStepFinished = ({ partial, said, last, size, planSteps }: FinishedStepFacts): AfterMerge => {
  const step = finishedStepOf(partial) ?? last + 1;
  const isCounted = stepNamed(partial) === null && rangeCounting(partial) === null;
  if (isCounted && size === 0) {
    if (planSteps === 0) return { stalled: `${said} It names no step, and the plan has no numbered steps, so nothing was queued: close the ticket, and file what remains as its own ticket, starting from: "${partial}"` };
    return { stalled: `${said} It names no step, so nothing was queued: queue it to start what remains` };
  }
  if (step >= size) return { stalled: `${said} ${beyondPlan({ step, size, counted: isCounted })}` };
  if (step <= last) return { stalled: `${said} Step ${step} is not after step ${last}: nothing was queued` };
  return { next: { step: step + 1, of: size, ...(isCounted && { counted: true as const }) } };
};

/**
 * Whether `part` is a part of the step after the last recorded one (`merged`) that the `partial` words leave unfinished: they name no step, or one before it, `step 0 of <M>` included. Words that name an impossible step, such as `step 3 of 2`, or a pass of a repeating step, are not. PURE.
 */
function isPartOfNextStep(partial: string, merged: readonly PlanStep[], part: PlanStep): boolean {
  const next = Math.max(0, ...merged.map(({ step }) => step)) + 1;
  const isMistake = isNamingImpossibleStep(partial) && stepNumberNamed(partial) !== 0;
  return part.step === next && repeatingStepOf(partial) === null && !isMistake && (finishedStepOf(partial) ?? 0) < part.step;
}

/**
 * Why a step at or past the plan's last queues nothing, worded for the card: it is the last step, which closes the ticket, or it is past the plan's end. PURE.
 * @param position where the step stands in the plan
 * @param position.step the step finished
 * @param position.size the number of steps the plan has
 * @param position.counted whether the board counted the step
 */
function beyondPlan({ step, size, counted }: BeyondPlanFacts): string {
  if (step > size) return `It names step ${step}, past the plan's last step, ${size}: nothing was queued`;
  return `${counted ? `The board counted it as step ${size} of ${size}` : `It names step ${size} of ${size}`}, the last, with Partial: the last step closes the ticket`;
}
