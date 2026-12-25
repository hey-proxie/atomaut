// @ts-check
/** This file stays in `board-view/`, since the page runs only what that folder holds and words its stall reasons from this file. */

import { blockerClearedHead } from "./blocker-cleared.ts";
import { isParked } from "./crashed-blockers.ts";
import { pullLabel } from "./pull-label.ts";
import { settledByPulls } from "./pull-settled.ts";
import { pullsOf, RESULT_KINDS, type ViewEntry } from "./view-types-and-filters.ts";

/** A step of the plan, numbered from 1, out of the plan's `of` steps. */
export type PlanStep = Readonly<{ step: number; of: number }>;

/** A step of the plan's record, and whether the board counted it (A11-173). */
export type StepRecord = PlanStep & Readonly<{ counted?: true }>;

/**
 * A step whose pull requests merged: the step, the web address of each pull request that finished it, and `counted` when the board counted the step because the declaration did not name it (A11-173). `cleared` is set when
 * the run that merged it had ended `needs-human`: its merge cleared the blocker it asked about, and the next step's card says so (A11-258).
 */
export type MergedStep = StepRecord & Readonly<{ prs: readonly string[]; cleared?: true; open?: true }>;

/**
 * The open pull request of the step before a run, which the run is stacked on (A11-557): the step it finished, the repository and web address of its pull request, its branch, and the commit that branch was at when the next step was queued
 * (`head`, null when unread). `started` is set when a worker of the step was started and the run queued again: its worktree is on its own branch. `ended` is set once the pull request merged or closed: the run's own pull request is then moved to the default branch, and the run no longer counts toward the stack's depth.
 * `changesRequested` is set while the sweep reads the pull request with changes requested at its head, naming that head (A11-557): the run is paused, and `answered` is set once the board started the round that answers that head, so one head is answered once.
 */
export type StepBase = Readonly<{ step: number; repo: string; url: string; branch: string; head: string | null; started?: true; ended?: "merged" | "closed"; changesRequested?: StepReview }>;

/** The review that holds the run above a step: the head of the step's pull request that changes were requested at, and whether the board started the round that answers it. */
export type StepReview = Readonly<{ head: string; answered?: true }>;

/** A step branch's suffix: `-step-<n>`. */
const STEP_BRANCH_SUFFIX = /-step-\d+$/;

/** Whether `branch` is the branch of a plan step stacked on the step before it ({@link stepBranchOf}). PURE. */
export const isStepBranch = (branch: string): boolean => STEP_BRANCH_SUFFIX.test(branch);

/** The branch step `step` of a ticket works on when it is stacked on the step before it: the ticket's own `branch`, with `-step-<step>` after it. A `branch` that already ends in a step suffix is the ticket's, so it is replaced and never doubled. PURE. */
export const stepBranchOf = (branch: string, step: number): string => `${branch.replace(STEP_BRANCH_SUFFIX, "")}-step-${step}`;

/** `step <N> of <M>`, as the ticket's plan numbers its steps and the brief tells a worker to word the `Partial:` line. */
const STEP_WORDS = /\bstep\s+(\d+)\s+of\s+(\d+)\b/i;

/** `step <N> of`, with or without a total after it. */
const STEP_OF = /\bstep\s+(\d+)\s+of\b/i;

/** `pass <N> of step <S> (repeats)`, a pass of a step the plan repeats. It has no `of <M>` after the step number, so neither {@link STEP_WORDS} nor {@link stepNumberNamed} reads it as a numbered step. */
const REPEAT_WORDS = /\bpass\s+(\d+)\s+of\s+step\s+(\d+)\s+\(repeats\)/i;

/** A pass of a repeating step: which pass, of which step of the plan. */
export type RepeatingStep = Readonly<{ pass: number; step: number }>;

/** A body's line that declares `label` with a colon, as `pr:open` reads `Partial:` (`pr-open-ticket.ts`): optionally a list bullet and bold, and the words after it. */
const declarationLine = (label: string): RegExp => new RegExp(String.raw`^\s*(?:[-*]\s+)?(?:\*\*|__)?${label}:(?:\*\*|__)?[ \t]*(\S.*)$`, "m");

const PARTIAL_LINE = declarationLine("Partial");

const PART_OF_LINE = declarationLine("Part-of");

/**
 * The step a pull request's body says it finishes: the first `step <N> of <M>` on its `Partial:` line, or null when the body has no such line or the line names no step (A11-175). A body with no
 * `Partial:` line is a pull request that finishes its ticket, and one with a `Partial:` line that names no step is one the reviewer holds to the whole ticket as before. PURE.
 * @param body the body of the pull request
 */
export function partialStepOf(body: string): PlanStep | null {
  const declared = partialLineOf(body);
  return declared === null ? null : stepNamed(declared);
}

/** The words of the `Partial:` line in `body`, or null when it has none. PURE. */
export const partialLineOf = (body: string): string | null => PARTIAL_LINE.exec(body)?.[1] ?? null;

/** The step the `Part-of: step K of M` line of `body` says the pull request is part of (HEY-323), or null when it has no such line or the line names no possible step. PURE. */
export function partOfStepOf(body: string): PlanStep | null {
  const declared = PART_OF_LINE.exec(body)?.[1];
  return declared === undefined ? null : stepNamed(declared);
}

/**
 * The step a `partial` declaration names: the first `step <N> of <M>` in it, any case, or null when it names none or names an impossible one (a step 0, or one past the
 * last). PURE.
 */
export function stepNamed(partial: string): PlanStep | null {
  const found = STEP_WORDS.exec(partial);
  if (found === null) return null;
  const [step, of] = [Number(found[1]), Number(found[2])];
  return step >= 1 && step <= of ? { step, of } : null;
}

/** `steps <N>-<M>`, `steps <N>–<M>`, `steps <N> to <M>` or `steps <N> through <M>`, optionally followed by `of <K>`: the steps a declaration says remain (HEY-225). */
const RANGE = String.raw`\bsteps\s+(\d+)\s*(?:-|–|—|to|through)\s*(\d+)\b(?:\s+of\s+(\d+)\b)?`;

/** A range with `remain` or `left` straight after it (`steps 3-5 remain`) or `remaining:` straight before it: a range that says steps are done (`steps 2-3 merged`) is not read as remaining. */
const RANGE_WORDS = [new RegExp(`${RANGE}[\\s,:;()]*(?:still\\s+)?(?:remain\\w*|left)\\b`, "i"), new RegExp(`\\bremain\\w*\\s*:?\\s*${RANGE}`, "i")];

/** The steps a declaration says remain: they run `from` through `to`, in a plan of `of` steps when the words give it. */
export type RemainingRange = Readonly<{ from: number; to: number; of: number | null }>;

/** The range of remaining steps the declaration `partial` is counted by (HEY-225), so a step read from it is named by the words and not counted: only one whose words name no step with `step <N> of`, which says the step it finished itself. PURE. */
export const rangeCounting = (partial: string): RemainingRange | null => (STEP_OF.test(partial) ? null : remainingRangeOf(partial));

/** Whether a range ending at `to` fits a plan of `of` steps, or one whose size the words do not give (`of` null). PURE. */
const endsWithin = (of: number | null, to: number): boolean => of === null || of >= to;

/**
 * The range of steps a `partial` declaration says remain, `steps 3-5 remain`: the first such range in it, any case, or null when it has none or an impossible one (it starts before step 2, ends before it starts, or its `of <K>` is less than its end). A
 * range says step `from - 1` finished, and that the plan has at least `of ?? to` steps (HEY-225). PURE.
 */
export function remainingRangeOf(partial: string): RemainingRange | null {
  const found = RANGE_WORDS.map((words) => words.exec(partial)).find((each) => each !== null);
  if (found === undefined || found === null) return null;
  const [from, to, of] = [Number(found[1]), Number(found[2]), found[3] === undefined ? null : Number(found[3])];
  return from >= 2 && to >= from && endsWithin(of, to) ? { from, to, of } : null;
}

/** The fields of a run that say which step of its plan it is on (A11-175): what it declared, the steps merged before it, and the paths the plan's step sections list. */
type StepFields = Readonly<{ partial?: string; continues?: Readonly<{ remains: string; part?: PlanStep }>; steps?: readonly MergedStep[]; stepPaths?: Readonly<Record<string, readonly string[]>> }>;

/**
 * The paths the plan's section for the run's current step lists, or null when the run has no current step or that section lists none. PURE.
 * @param run the run whose current step's paths are read
 */
export function currentStepPaths(run: StepFields): readonly string[] | null {
  const step = currentStepOf(run);
  const own = step === null ? undefined : run.stepPaths?.[String(step)];
  return own === undefined || own.length === 0 ? null : own;
}

/**
 * The plan step a run is on (A11-175), or null for a run that is no step of a plan: for a further part of a step (HEY-353) that step, until its `partial` says it finished it; else the step its `partial` names, a repeating one included (a finished run whose partial pull request is open); else the repeating step of a queued or running pass, whose `continues` names it (HEY-301); else the step after the last
 * merged one (a run queued or running for the next step); else step 1, when the plan's step sections list paths. A run with no current step is a single-step run. PURE.
 * @param run the run whose current step is read
 * @param run.partial the words its worker declared, when it has declared any
 * @param run.continues the pass of a repeating step the board queued it for, when it is one
 * @param run.steps the steps of the plan merged before it
 * @param run.stepPaths the paths of each step section of the plan, by step number
 */
export function currentStepOf({ partial, continues, steps, stepPaths }: StepFields): number | null {
  const unfinished = unfinishedPartOf(partial, continues?.part);
  if (unfinished !== null) return unfinished;
  const named = partial === undefined ? repeatingStepOf(continues?.remains ?? "") : (stepNamed(partial) ?? repeatingStepOf(partial));
  if (named !== null) return named.step;
  if (steps !== undefined && steps.length > 0) return Math.max(...steps.map(({ step }) => step)) + 1;
  return Object.keys(stepPaths ?? {}).length > 0 ? 1 : null;
}

/** The step `part` a run is a further part of, while the run's `partial` does not say it, or a later one, is finished and is no pass of a repeating step; else null. PURE. */
function unfinishedPartOf(partial: string | undefined, part: PlanStep | undefined): number | null {
  if (part === undefined) return null;
  const words = partial ?? "";
  return repeatingStepOf(words) === null && (finishedStepOf(words) ?? 0) < part.step ? part.step : null;
}

/** The pass of a repeating step a `partial` declaration names, `pass <N> of step <S> (repeats)` in any case and anywhere in it, or null when it names none. PURE. */
export function repeatingStepOf(partial: string): RepeatingStep | null {
  const found = REPEAT_WORDS.exec(partial);
  return found === null ? null : { pass: Number(found[1]), step: Number(found[2]) };
}

/** The words that follow the pass marker in `words`, or nothing when `words` holds no marker. PURE. */
export function wordsAfterPass(words: string): string {
  const found = REPEAT_WORDS.exec(words);
  return found === null ? "" : words.slice(found.index + found[0].length);
}

/** The pull requests that are work of runs before `entry`, so none of its own: those of the plan steps already merged, and those of the earlier runs it continues (the earlier passes of a repeating step, HEY-301). PURE. */
export function earlierPullsOf(entry: Pick<ViewEntry, "steps" | "continues">): Set<string> {
  return new Set([...(entry.steps ?? []).flatMap(({ prs }) => prs), ...(entry.continues?.prs ?? [])]);
}

/** Every pull request the run `entry` has merged of its loop, each once (HEY-301): the ones earlier passes or earlier parts of its step (HEY-353) merged, when the board queued it as a pass or a further part, then its own. Any other run has only its own. PURE. */
export function loopPullsOf(entry: ViewEntry): string[] {
  const isLoop = entry.continues?.part !== undefined || repeatingStepOf(entry.continues?.remains ?? "") !== null;
  const earlier = isLoop ? (entry.continues?.prs ?? []) : [];
  return [...new Set([...earlier, ...mergedUrlsOf(entry)])];
}

/** What a merged partial pull request leads to: the next step to queue, `counted` when the board counted the step the declaration finished; why nothing is queued, worded for the card; the pass of a repeating step it was, after which the plan stays where it is; or the step `again` to queue, which the merged pull requests were only a part of (HEY-353). */
export type AfterMerge = Readonly<{ next: PlanStep & Readonly<{ counted?: true }> } | { stalled: string } | { repeats: RepeatingStep } | { again: PlanStep }>;

/** A step of the plan's record as the sweep reads it: its number and, when the record has them, the pull requests it merged on and whether it is still open (A11-557). */
type RecordedStep = PlanStep & Partial<Pick<MergedStep, "prs" | "open">>;

/**
 * The step of the plan that remains for `entry` (HEY-106), or null when none does: for a finished run whose partial pull requests merged ({@link afterMergeOf}), the step after the highest one the plan's record or the declaration shows as done. That is the
 * step the board queues itself, and also the step a stall leaves behind, when the declaration is not past the record (`Step 1 is not after step 4`) and the plan has steps after the record's last. It is none when the step finished is the plan's last or past
 * it, when the declaration names no step the board can count, for a plan with no numbered steps, and for a pass of a repeating step, which no merge finishes: no numbered step is left to queue. PURE.
 */
export function remainingStepOf(entry: ViewEntry): PlanStep | null {
  const { partial, steps = [] } = entry;
  const after = afterMergeOf(entry);
  if (after !== null && "again" in after) return after.again;
  if (partial === undefined || !mayLeaveStep(after)) return null;
  return stepAfterDeclaration(partial, steps, entry.planSteps);
}

/**
 * The step of the plan that remains after a merged partial declaration `partial`, given the plan's record `steps` and the number of numbered steps its file has (`planSteps`): the step after the highest one the record or the declaration shows as done,
 * or null when that is the plan's last or past it, or the declaration names an impossible step. It reads no gate on the run: {@link remainingStepOf} adds the board's, and a person's Queue reads none (HEY-225). PURE.
 */
export function stepAfterDeclaration(partial: string, steps: readonly PlanStep[], planSteps: number | undefined): PlanStep | null {
  if (namesImpossibleStep(partial) || repeatingStepOf(partial) !== null) return null;
  const last = Math.max(0, ...steps.map(({ step }) => step));
  const highest = Math.max(last, finishedStepOf(partial) ?? last + 1);
  const size = planSizeOf(partial, steps, planSteps);
  return highest < size ? { step: highest + 1, of: size } : null;
}

/** Whether what follows a merge, `after`, can leave a step of the plan to queue: it is a merged partial pull request's, and not a pass of a repeating step. PURE. */
const mayLeaveStep = (after: AfterMerge | null): boolean => after !== null && !("repeats" in after);

/** Whether the declaration `partial` has `step <N> of <M>` words that name no step of a plan, such as `step 3 of 2`. PURE. */
const namesImpossibleStep = (partial: string): boolean => stepNamed(partial) === null && STEP_WORDS.test(partial);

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
  const next = awaitsNextPass(entry) ? "the board queues the next pass" : `nothing queued, and the plan stays on step ${step}`;
  return `step ${step} repeats: pass ${pass} merged; ${next}`;
}

/**
 * Whether `entry` is a finished run between passes of a repeating step (HEY-140): its pull requests merged, and the run is still live, which is that its worker handed nothing back (its outcome is a pull request result, the board has
 * not handed it to a person, and it is not parked on a question). Such a run waits: no person is asked. PURE.
 */
export function awaitsNextPass(entry: ViewEntry): boolean {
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
const isTrackerDone = (entry: ViewEntry): boolean => entry.trackerState === "completed" || entry.trackerState === "canceled" || entry.trackerState === "duplicate";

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

/** What merged pull requests declared: the `Partial:` words, and the step their `Part-of:` line names, when they have one. */
export type MergedDeclaration = Readonly<{ partial: string; part: PlanStep | undefined }>;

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
  const last = Math.max(0, ...merged.map(({ step }) => step));
  if (stepNamed(partial) === null && STEP_WORDS.test(partial)) return { stalled: `${said} It names no step, so nothing was queued: queue it to start what remains` };
  return afterStepFinished({ partial, said, last, size: planSizeOf(partial, merged, planSteps), planSteps });
}

const afterStepFinished = ({ partial, said, last, size, planSteps }: Readonly<{ partial: string; said: string; last: number; size: number; planSteps: number | undefined }>): AfterMerge => {
  const step = finishedStepOf(partial) ?? last + 1;
  const isCounted = stepNamed(partial) === null && rangeCounting(partial) === null;
  if (isCounted && size === 0) {
    if (planSteps === 0) return { stalled: `${said} It names no step, and the plan has no numbered steps, so nothing was queued: close the ticket, and file what remains as its own ticket, starting from: "${partial}"` };
    return { stalled: `${said} It names no step, so nothing was queued: queue it to start what remains` };
  }
  if (step >= size) return { stalled: `${said} ${beyondPlan({ step, size, counted: isCounted })}` };
  if (step <= last) return { stalled: `${said} Step ${step} is not after step ${last}: nothing was queued` };
  return { next: { step: step + 1, of: size, ...(isCounted ? { counted: true as const } : {}) } };
};

/**
 * Whether `part` is a part of the step after the last recorded one (`merged`) that the `partial` words leave unfinished: they name no step, or one before it, `step 0 of <M>` included. Words that name an impossible step, such as `step 3 of 2`, or a pass of a repeating step, are not. PURE.
 */
function isPartOfNextStep(partial: string, merged: readonly PlanStep[], part: PlanStep): boolean {
  const next = Math.max(0, ...merged.map(({ step }) => step)) + 1;
  const isMistake = namesImpossibleStep(partial) && stepNumberNamed(partial) !== 0;
  return part.step === next && repeatingStepOf(partial) === null && !isMistake && (finishedStepOf(partial) ?? 0) < part.step;
}

/** The number of steps the plan has, as the declaration `partial` and the record `steps` give it: the declaration's `of`, else its range's, else the record's, else `planSteps`; 0 when none does. PURE. */
const planSizeOf = (partial: string, steps: readonly PlanStep[], planSteps: number | undefined): number => {
  const range = rangeCounting(partial);
  return stepNamed(partial)?.of ?? range?.of ?? steps.at(-1)?.of ?? planSteps ?? range?.to ?? 0;
};

/** The step the declaration `partial` says finished, in the words it names it in: `step <N> of <M>`, `step <N> of`, or the step before a range of remaining ones (`steps 3-5 remain` finished step 2); null when it names none. PURE. */
const finishedStepOf = (partial: string): number | null => {
  const range = rangeCounting(partial);
  return stepNamed(partial)?.step ?? stepNumberNamed(partial) ?? (range === null ? null : range.from - 1);
};

/**
 * The first `step <N> of` a declaration names without a total, such as `step 2 of the plan`: the words the brief tells a worker to write, cut short. A bare `step 2` is not read, since
 * `step 2 remains` and `step 2 done` say opposite things. Null when it names none.
 * @param partial the declaration whose step is read
 */
const stepNumberNamed = (partial: string): number | null => {
  const found = STEP_OF.exec(partial);
  return found === null ? null : Number(found[1]);
};

/**
 * Why a step at or past the plan's last queues nothing, worded for the card: it is the last step, which closes the ticket, or it is past the plan's end. PURE.
 * @param position where the step stands in the plan
 * @param position.step the step finished
 * @param position.size the number of steps the plan has
 * @param position.counted whether the board counted the step
 */
function beyondPlan({ step, size, counted }: Readonly<{ step: number; size: number; counted: boolean }>): string {
  if (step > size) return `It names step ${step}, past the plan's last step, ${size}: nothing was queued`;
  return `${counted ? `The board counted it as step ${size} of ${size}` : `It names step ${size} of ${size}`}, the last, with Partial: the last step closes the ticket`;
}

/** A step of the plan's record as a card words it: the pull requests and `cleared` are what a card of a step that cleared a blocker adds (A11-258). */
type StepOnCard = StepRecord & Partial<Pick<MergedStep, "prs" | "cleared" | "open">>;

/**
 * The line a run queued for the next step carries, `step 1 of 9 merged; step 2 queued`, or null for a run that is no later step. After a step that cleared a `needs-human` blocker it names the merged pull
 * requests instead, `the blocker cleared: a11ign/agent-org #1885 merged; step 2 of 2 queued` (A11-258). PURE.
 * @param merged the steps of the plan's record, in order
 */
export const stepQueuedLine = (merged: readonly StepOnCard[]): string | null => stepLine(merged, "queued");

/**
 * The same line once the run has started, `step 1 of 9 merged; step 2 running`. PURE.
 * @param merged the steps of the plan's record, in order
 */
export const stepRunningLine = (merged: readonly StepOnCard[]): string | null => stepLine(merged, "running");

/** What a step the board counted says of it: the declaration named no step (A11-173). */
const COUNTED_WORDS = "counted by the board: the Partial line named no step";

/** What a card says of a step queued, or running, while the pull request of the step before it, `last`, is still in review (A11-557): it is stacked on it, and that step is open, not merged. `counted` is what the card adds of a step the board counted, and `state` says whether it is queued or running. PURE. */
const stackedStepLine = (last: StepOnCard, counted: string, state: "queued" | "running"): string =>
  `Stacked on step ${last.step} (${(last.prs ?? []).map(pullNumberOf).join(", ")}); step ${last.step} of ${last.of} is open${counted}; step ${last.step + 1} ${state}`;

function stepLine(merged: readonly StepOnCard[], state: "queued" | "running"): string | null {
  const last = merged.at(-1);
  if (last === undefined) return null;
  const counted = last.counted ? ` (${COUNTED_WORDS})` : "";
  if (last.open === true) return stackedStepLine(last, counted, state);
  if (last.cleared === true && last.prs !== undefined && last.prs.length > 0) return `${blockerClearedHead(last.prs.map(pullLabel).join(", "))}${counted}; step ${last.step + 1} of ${last.of} ${state}`;
  return `step ${last.step} of ${last.of} merged${counted}; step ${last.step + 1} ${state}`;
}

/** The line that `run`, a queued or running pass, carries in its `state`, `step 3 repeats: pass 3 queued` (HEY-301), or null for a run that is no pass. PURE. */
export function passLine(run: Pick<StepFields, "partial" | "continues">, state: "queued" | "running"): string | null {
  const pass = passOfRun(run);
  return pass === null ? null : `step ${pass.step} repeats: pass ${pass.pass} ${state}`;
}

/** The line that `run`, queued or running as a further part of a step (HEY-353), carries in its `state`, `part of step 4 of 4 merged (#15); step 4 queued again`, read off what it `continues`, or null for any other run. PURE. */
export function partLine({ continues }: Pick<ViewEntry, "continues">, state: "queued" | "running"): string | null {
  if (continues?.part === undefined) return null;
  const { prs, part: { step, of } } = continues;
  const lead = prs.length > 1 ? `${prs.length} parts` : "part";
  return `${lead} of step ${step} of ${of} merged (${prs.map(pullNumberOf).join(", ")}); step ${step} ${state} again`;
}

/** A run's pass of a repeating step, with the words that name it. */
export type RunPass = RepeatingStep & Readonly<{ words: string }>;

/**
 * The pass of a repeating step a run is (HEY-301), or null when it is none: the one its `partial` names, or else, for a run that declared none, the one the board queued it for (the `remains` of `continues`). A run whose `partial` names something else has
 * moved on from the loop. PURE.
 */
export function passOfRun({ partial, continues }: Pick<StepFields, "partial" | "continues">): RunPass | null {
  const words = partial ?? continues?.remains;
  const pass = words === undefined ? null : repeatingStepOf(words);
  return words === undefined || pass === null ? null : { ...pass, words };
}

/** The number of a pull request, with its hash, as a card names it (`#811`), read off its web address `url`; the address itself when it is no pull request's. PURE. */
export function pullNumberOf(url: string): string {
  const found = /\/pull\/(\d+)\/?$/.exec(url);
  return found === null ? url : `#${found[1]}`;
}
