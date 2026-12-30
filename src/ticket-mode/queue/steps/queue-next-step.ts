// @ts-check
import { settledByPulls } from "../../board-view/pull-requests/pull-settled.ts";
import { stepBranchOf } from "../../board-view/steps/plan-steps.ts";
import type { MergedStep, PlanStep, RunPass } from "../../board-view/steps/plan-steps.types.ts";
import { afterDeclaredMerge, afterMergeOf, loopPullsOf, mergedPartOf, mergedUrlsOf, recordedBefore, stepAfterDeclaration } from "../../board-view/steps/plan-steps/after-merge.ts";
import { passOfRun } from "../../board-view/steps/plan-steps/card-lines.ts";
import { rangeCounting, stepNamed } from "../../board-view/steps/plan-steps/declaration.ts";
import type { ViewEntry } from "../../board-view/view-types-and-filters.ts";
import { RESULT_KINDS } from "../../board-view/view-types-and-filters.ts";
import { isParked } from "../../board-view/waits/crashed-blockers.ts";
import type { Continues, Entry, Queue } from "../queue-entries-and-outcomes.ts";
import { find, replace, SETTLED } from "../queue-entries-and-outcomes.ts";
import { logEvent } from "../run-log.ts";
import { planReadOf } from "../ticket-reads/queue-ticket-text.ts";
import type { Continuation, CountedStep, MergedStepRef, NextPartRun, NextStepRun, NextStepStart, QueuedContinuation, QueuedNextStep } from "./queue-next-step.types.ts";
import { idlePassOf, loopDoneStep, nextPassWords } from "./queue-pass-ending.ts";

/**
 * The finished runs whose partial pull requests merged and whose next plan step the board queues itself: declared partial, with the merged bodies read, not parked (a parked `needs-human` run is released first), whose pull requests have all
 * merged or closed with one merged, whose ticket the tracker has not finished, and whose step, named or counted by the board, is below the plan's last and past every step
 * already merged. Each is paired with the step it finished. PURE.
 * A plan with numbered steps ships one pull request for each, so each merged step queues the next.
 * @param queue the queue whose finished runs are read
 */
export function nextStepRuns(queue: Queue): NextStepRun[] {
  const runs: NextStepRun[] = [];
  for (const entry of queue.entries) {
    const after = isParked(entry) ? null : afterMergeOf(entry);
    if (after !== null && "next" in after) runs.push({ entry, step: mergedStepOf(entry, after.next) });
  }
  return runs;
}

/**
 * The finished runs whose merged pull requests were only a part of a step, which the board queues again (HEY-353), each with what the run for the next part continues. Not parked, as {@link nextStepRuns}. PURE.
 * @param queue the queue whose finished runs are read
 */
export function nextPartRuns(queue: Queue): NextPartRun[] {
  const runs: NextPartRun[] = [];
  for (const entry of queue.entries) {
    const after = isParked(entry) ? null : afterMergeOf(entry);
    if (after !== null && "again" in after && entry.partial !== undefined) runs.push({ entry, part: after.again, continues: partContinuation(entry, entry.partial, after.again) });
  }
  return runs;
}

/** What the next part of the step `part` continues from the run `entry`: every part merged so far, and the `words` of the last one. PURE. */
const partContinuation = (entry: ViewEntry, words: string, part: PlanStep): Continues => ({ remains: words, prs: loopPullsOf(entry), part });

/**
 * The step of `entry` that finished when its partial pull requests merged, given `next`, the step that follows it: the pull requests that merged, those of every pass when the step repeats, and `counted` and `cleared` as the card words them. PURE.
 * @param entry the finished run
 * @param next the step that follows the one that finished
 */
export const mergedStepOf = (entry: ViewEntry, next: PlanStep & CountedStep): MergedStep => {
  const isCleared = entry.outcome?.kind === "needs-human";
  return { step: next.step - 1, of: next.of, prs: loopPullsOf(entry), ...(next.counted && { counted: true as const }), ...(isCleared && { cleared: true as const }) };
};

/**
 * The sentence that points a person at Queue for `entry`, a merged partial run it can continue ({@link continuationOf}), or null when Queue would not continue it. PURE.
 * @param entry the ticket's run
 */
export function queueToContinue(entry: ViewEntry): string | null {
  const next = continuationOf(entry);
  if (next === null || "refused" in next) return null;
  const said = idlePassOf(entry) === null ? "partial pull requests merged" : "last pass merged nothing";
  return `${entry.ticket.key}'s ${said}: queue it to start what remains (${startedBy(next)})`;
}

/** What queuing `next` starts, as {@link queueToContinue} names it. PURE. */
const startedBy = (next: MergedStepRef | Continues): string => {
  if ("step" in next) return `step ${next.step.step + 1} of ${next.step.of}`;
  return next.part === undefined ? next.remains : `step ${next.part.step} of ${next.part.of}`;
};

/**
 * The finished runs whose plan's step count the board has to read: declared partial (the merged bodies read), not parked, whose pull requests merged and whose ticket the tracker has not
 * finished, whose declaration gives no `of <M>` and no range of remaining steps, with no `of` in the record of steps already merged, and no count recorded yet. PURE.
 * @param queue the queue whose finished runs are read
 */
export const planStepsUnread = (queue: Queue): Entry[] => queue.entries.filter((entry) => entry.phase === "finished" && !isParked(entry) && !SETTLED.has(entry.trackerState ?? "")
  && entry.partial !== undefined && entry.declared !== undefined && entry.planSteps === undefined && (entry.steps ?? []).length === 0 && stepNamed(entry.partial) === null && rangeCounting(entry.partial) === null && settledByPulls(entry) === "completed");

/**
 * Record how many numbered steps `key`'s plan has, on its finished run; 0 is recorded too, so a plan with none is not read again.
 * @param queue the queue to record in
 * @param key the ticket key of the run
 * @param planSteps how many numbered steps the plan has
 */
export const recordPlanSteps = (queue: Queue, key: string, planSteps: number): Queue => replace(queue, key, (entry) => (entry.phase === "finished" ? { ...entry, planSteps } : entry));

/**
 * What a person's Queue does with `entry`, and the one answer queue, retry, respond and close read, so the four never disagree. A finished pass of a repeating step is continued by its next pass, or by the next step when it ended the loop, whether it merged ({@link mergedContinuation}) or merged nothing ({@link idleContinuation}). Null when `entry` is neither, or has no `Partial` words, or has no step left and its outcome is no pull request result (RESULT_KINDS): such a run is not this case. A refusal when the merged bodies declared `closes` (reviewed as the whole ticket), the tracker canceled the ticket or closed it as a duplicate,
 * or the run is parked (its workspace is closed first). Otherwise the numbered step that remains (a declaration the board stalled on may still leave one after the record's last), read WITHOUT the gates the board's own sweep waits on (the tracker's Completed, the unread bodies), since a person's word is the override
 * those gates wait for; or, where no step can be counted, the words of what remains and the pull requests that merged. PURE.
 * @param entry the finished run
 */
export function continuationOf(entry: ViewEntry): Continuation | null {
  const words = entry.partial;
  return words !== undefined && isMergedResult(entry) ? mergedContinuation(entry, words) : idleContinuation(entry);
}

/**
 * {@link continuationOf} for `entry`, a finished run whose partial pull requests, with the `Partial` words `words`, merged. PURE.
 * @param entry the finished run
 * @param words the `Partial` words of the run
 */
function mergedContinuation(entry: ViewEntry, words: string): Continuation | null {
  const refused = refusalToContinue(entry);
  if (refused !== null) return { refused };
  const pass = passOfRun(entry);
  if (pass !== null) return nextPassOf(entry, pass);
  const steps = entry.steps ?? [];
  const after = afterDeclaredMerge({ partial: words, part: mergedPartOf(entry) }, recordedBefore(words, steps, mergedUrlsOf(entry)), steps.at(-1)?.of ?? entry.planSteps);
  if ("again" in after) return partContinuation(entry, words, after.again);
  const next = "next" in after ? after.next : stepAfterDeclaration(words, steps, entry.planSteps);
  if (next !== null) return { step: mergedStepOf(entry, next) };
  return RESULT_KINDS.has(entry.outcome?.kind ?? "") ? { remains: words, prs: loopPullsOf(entry) } : null;
}

/**
 * {@link continuationOf} for `entry` as a finished pass of a repeating step that merged nothing, or null when it is none. PURE.
 * @param entry the finished run
 */
function idleContinuation(entry: ViewEntry): Continuation | null {
  const pass = idlePassOf(entry);
  if (pass === null) return null;
  const refused = refusalToContinue(entry);
  if (refused !== null) return { refused };
  const next = loopDoneStep(entry);
  return next === null ? nextPassOf(entry, pass) : { step: mergedStepOf(entry, next) };
}

/**
 * The next pass of the pass `entry` was: its words, and every pull request the loop has merged. PURE.
 * @param entry the run that finished
 * @param pass the pass that run was
 */
const nextPassOf = (entry: ViewEntry, pass: RunPass): Continuation => ({ remains: nextPassWords(entry, pass), prs: loopPullsOf(entry) });

/**
 * Whether `entry` is a finished run whose own pull requests settled with one merged. PURE.
 * @param entry the run
 */
const isMergedResult = (entry: ViewEntry): boolean => entry.phase === "finished" && settledByPulls(entry) === "completed";

/**
 * Why the finished run `entry` is not continued by a person's Queue, or null when it is. PURE.
 * @param entry the finished run
 */
function refusalToContinue(entry: ViewEntry): string | null {
  const { key } = entry.ticket;
  if (isParked(entry)) return `${key} still holds its workspace: close it first, then queue it`;
  if (entry.declared?.kind === "closes") return `${key}'s merged pull requests declared Closes, so they were reviewed as the whole ticket: file what remains as its own ticket`;
  if (entry.trackerState === "canceled" || entry.trackerState === "duplicate") return `${key}'s ticket is ${entry.trackerState === "canceled" ? "canceled" : "closed as a duplicate"} in the tracker: reopen it first, then queue it`;
  return null;
}

/**
 * Queue what remains of the ticket of `queued`, which no numbered step names, on `queue`, in place of its finished run: the run {@link nextStepRun} makes, with `continues` naming the pull requests that merged and what the last run declared remained, for the brief. A run that is not finished is left as it is.
 * `why` is what the log says queued it: a person's Queue (`continue`), or the board's sweep for the next pass of a repeating step (`next-pass`).
 * @param queue the queue to change
 * @param queued the ticket key, the `continues` the brief reads, the time `now`, and the `why` the log records
 */
export function queueContinuation(queue: Queue, queued: QueuedContinuation): Queue {
  const { key, continues, now, why = "continue" } = queued;
  const replaced = replace(queue, key, (entry) => (entry.phase === "finished" ? { ...nextStepRun(entry, { step: null, base: undefined }, now), continues } : entry));
  return find(queue, key)?.phase === "finished" ? logEvent(replaced, key, { at: now, body: { kind: "requeued", why } }) : replaced;
}

/**
 * Queue the next plan step of `key`'s run at `now`, in place of its finished run: see {@link nextStepRun}. A run that is not finished is left as it is. With `base`, the step is stacked on the open pull request of the step before it
 * (`queue-stacked-step.ts`).
 * @param queue the queue to change
 * @param key the ticket key of the run
 * @param options the step that finished, when it is queued, and the step before it when this step is stacked on that step's open pull request
 * @param options.step the step that finished
 * @param options.now the time the step is queued
 * @param options.base the step before it, when this step is stacked on that step's open pull request
 */
export function queueNextStep(queue: Queue, key: string, { step, now, base }: QueuedNextStep): Queue {
  const queued = replace(queue, key, (entry) => (entry.phase === "finished" ? nextStepRun(entry, { step, base }, now) : entry));
  return find(queue, key)?.phase === "finished" ? logEvent(queued, key, { at: now, body: { kind: "requeued", why: "next-step" } }) : queued;
}

/**
 * The run for the next step of a plan, queued at `now` in place of `entry`, whose partial pull requests merged and finished `step`: the same ticket, model, effort,
 * plan paths (and the paths of each of its steps) and repositories, and `steps` with `step` appended. It is a fresh worker: it has no session, no plan to wait for (the plan is attached), and none of the finished
 * run's outcome, pull requests, declaration or state move. Not `movedFrom`: the first step merged, so the ticket has started, and a later step that ends with no pull
 * request must not put it back in Todo. PURE.
 * @param entry the finished run
 * @param next the step that finished, and its `base` when it is stacked on the open pull request of the one before it: the step then works on a branch of its own, `<ticket branch>-step-<n>` ({@link stepBranchOf}), made from the lower step's branch, and records the lower pull request as its `stepBase`
 * @param now the time the run is queued
 */
function nextStepRun(entry: Entry, next: NextStepStart, now: number): Entry {
  const { step, base } = next;
  const { ticket: own, repos, model, effort, planned, paths, stepPaths, plannedRepo, projectRepo, hasNoProjectRepo, planSteps, brokenBlockers } = entry;
  const steps = step === null ? (entry.steps ?? []) : withStepRecorded(entry.steps ?? [], step);
  const ticket = base === undefined || step === null ? own : { ...own, branch: stepBranchOf(base.branch, step.step + 1) };
  return { ticket, repos, model, effort, ...(base !== undefined && { stepBase: base }), ...(planned && { planned }), ...(brokenBlockers && { brokenBlockers }), ...(paths && { paths }), ...(stepPaths && { stepPaths }), ...(plannedRepo !== undefined && { plannedRepo }),
    ...(projectRepo !== undefined && { projectRepo }), ...(hasNoProjectRepo && { hasNoProjectRepo }), ...(planSteps !== undefined && { planSteps }), ...planReadOf(entry), steps, phase: "queued", queuedAt: now };
}

/**
 * The record `steps` with the step `finished` recorded once: where it was recorded already, open when a round on its pull request carried it along while the step above it waited, or merged on other pull requests, its record is replaced by one with every pull request it merged on. PURE.
 * @param steps the steps already recorded
 * @param finished the step that finished
 */
function withStepRecorded(steps: readonly MergedStep[], finished: MergedStep): MergedStep[] {
  const earlier = steps.filter(({ step }) => step === finished.step);
  return [...steps.filter(({ step }) => step !== finished.step), { ...finished, prs: [...new Set([...earlier.flatMap(({ prs }) => prs), ...finished.prs])] }];
}

/**
 * Drop the declaration of what remains of `key`'s ticket: a worker's `done` says nothing remains to build, and a round that ends as `reviewed` instead keeps it unless this is called.
 * @param queue the queue to change
 * @param key the ticket key of the run
 */
export const clearPartial = (queue: Queue, key: string): Queue => replace(queue, key, ({ partial: _declared, ...entry }) => entry);
