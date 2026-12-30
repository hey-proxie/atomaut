// @ts-check
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import type { MergedStep, StepBase } from "../../board-view/steps/plan-steps.types.ts";
import { isStepPaused } from "../../board-view/steps/step-stack.ts";
import type { Entry, Queue } from "../queue-entries-and-outcomes.ts";
import { find, replace, SETTLED } from "../queue-entries-and-outcomes.ts";
import { reviewRound } from "../queue-entries-and-outcomes/resumed-rounds.ts";
import { hasRoundsLeft } from "../rounds/queue-round-cap.ts";
import { logEvent, shortReason } from "../run-log.ts";
import type { StackedStep, UnansweredStep } from "./queue-stacked-step.types.ts";
export { isStepPaused as stepPaused } from "../../board-view/steps/step-stack.ts";


/**
 * The finished runs whose next plan step the board queues on their open pull request: NONE (HEY-184). A run's pull request is based on the default branch, since GitHub will not auto-merge a pull request stacked on another's (A11-557 stacked the next step on the open one),
 * so the next step is queued after the pull request below it merges (`nextStepRuns`). A step already recorded as stacked keeps its stack, and the rest of this file drains it. PURE. Its `_queue` is not read.
 */
export function stackedStepRuns(_queue: Queue): StackedStep[] {
  return [];
}

/**
 * Record that the pull request `key`'s run is stacked on ended, `merged` or `closed`: the run's `stepBase` keeps its branch, which the run's own pull request is moved off, and no longer counts toward the stack's depth; the step it finished
 * is not open any more once it merged. A QUEUED run whose base merged before it started (one a retry queued again has started: its worktree is on its own branch) is no stacked run any more: it is the next step queued after a merge, which works on the earlier step's branch as `queue-next-step.ts` made it. A run with no
 * step base, or one that ended already, is left as it is. Returns `queue` with the change, for the run `key` and the way the base `ended`. PURE.
 */
export const recordStepEnded = (queue: Queue, key: string, ended: "merged" | "closed"): Queue =>
  replace(queue, key, (entry) => (entry.stepBase === undefined || entry.stepBase.ended !== undefined ? entry : stepEnded(entry, entry.stepBase, ended)));

/** The run `entry` once its base `base` ended, `ended`: unwound to the sequential next step when it is queued and the base merged, else keeping the base marked ended. PURE. */
function stepEnded(entry: Entry, base: StepBase, ended: "merged" | "closed"): Entry {
  const closing = withSteps(entry, ended === "merged" ? entry.steps?.map((step) => (step.prs.includes(base.url) ? withoutKeys(step, "open") : step)) : entry.steps);
  return ended === "merged" && entry.phase === "queued" && base.started !== true
    ? { ...withoutKeys(closing, "stepBase"), ticket: { ...entry.ticket, branch: base.branch } }
    : { ...closing, stepBase: { ...base, ended } };
}

/** The run `entry` with its record of `steps`, when it has one. */
const withSteps = (entry: Entry, steps: readonly MergedStep[] | undefined): Entry => (steps === undefined ? entry : { ...entry, steps });

/**
 * Record what the sweep read of the review of the pull request the run `key` is stacked on (A11-557): `head`, the commit it has changes requested at, or null when it has none there. The run is paused while one is recorded ({@link isStepPaused}). A head read again keeps what
 * the board did about it (`answered`), so one head is answered once; a new head is a new review. A run with no step base, or one whose base ended, is left as it is. Returns `queue` with the change, and the same `queue` when nothing changed. PURE.
 */
export function recordStepReview(queue: Queue, key: string, head: string | null): Queue {
  const base = find(queue, key)?.stepBase;
  if (base === undefined || base.ended !== undefined || (base.changesRequested?.head ?? null) === head) return queue;
  return replace(queue, key, (entry) => ({ ...entry, stepBase: head === null ? withoutKeys(base, "changesRequested") : { ...base, changesRequested: { head } } }));
}

/**
 * The round that answers the review of the step below the queued step `key` at `now` (A11-557), ahead of the step: its entry in `queue` is replaced by a review round over the lower pull request, on the lower step's branch, and the step it was queued for waits in `afterRound` until the
 * round has pushed (`restoreAfterRound`), marked as answered at that head. The round counts as one of the board's own, and logs a `round` of cause `feedback`. A step that has started, or that holds a worker, is not given one: its worktree is on its own branch, which the round
 * would have to leave. It waits, paused. The queue as it was for a run that may not take one. PURE.
 */
export function answerStepReview(queue: Queue, key: string, now: number): Queue {
  const entry = find(queue, key);
  const below = entry === undefined ? null : unansweredBelow(entry);
  if (entry === undefined || below === null) return queue;
  const { base, head } = below;
  const feedback = `Changes were requested on step ${base.step}'s pull request ${base.url} at ${head}. Answer them on step ${base.step}'s branch ${base.branch}, and push there; step ${base.step + 1} waits until you have.`;
  const held: Entry = { ...entry, stepBase: { ...base, changesRequested: { head, answered: true } } };
  const round: Entry = { ...onStepBelow(reviewRound(entry, [{ repo: base.repo, url: base.url }], now), base), feedback, rounds: (entry.rounds ?? 0) + 1, afterRound: held };
  return logEvent({ ...queue, entries: [...queue.entries.filter((other) => other.ticket.key !== key), round] }, key, { at: now, body: { kind: "round", cause: "feedback", reason: shortReason(feedback) } });
}

/** The review of the step below that the board may start a round for on the run `entry`, with the step base it is on: it is not answered at its head, and the run is a step queued and not started, with no worker, and a round of the board's own left. Null for any other. PURE. */
function unansweredBelow(entry: Entry): UnansweredStep | null {
  const { stepBase: base } = entry;
  const review = base?.changesRequested;
  if (base === undefined || review === undefined || review.answered === true) return null;
  return isStepPaused(entry) && isQueuedUnstarted(entry, base) && hasRoundsLeft(entry) ? { base, head: review.head } : null;
}

/** Whether the run `entry`, stacked on `base`, is a step that is queued and not started: no round, talk session or held round, no worker, and its ticket not finished by the tracker. */
const isQueuedUnstarted = (entry: Entry, base: StepBase): boolean =>
  entry.phase === "queued" && base.started !== true && !SETTLED.has(entry.trackerState ?? "") && isOnNoRound(entry);

/** Whether the run `entry` is in no round: it answers no review, is no talk session, holds no round back and has no workspace. */
const isOnNoRound = (entry: Entry): boolean => entry.review === undefined && entry.talk !== true && entry.afterRound === undefined && entry.workspace === undefined;

/**
 * The review round `round` of a step stacked on the step before it, `base`, moved onto that step: it works on step N's branch and is stacked on nothing, since the pull request it answers is the one below. The worktree it finds there is the lower step's, which no step
 * above it has made a branch in (a step that has started is not moved, {@link unansweredBelow}). PURE.
 */
export const onStepBelow = (round: Entry, base: StepBase): Entry => ({ ...withoutKeys(round, "stepBase"), ticket: { ...round.ticket, branch: base.branch } });

/** Whether `round` is a round of the step stacked on `stashed`'s base: it worked on that step's branch, and `stashed`, the step it held back, is still stacked on it. PURE. */
export const isRoundBelow = (round: Entry, stashed: Entry): boolean => stashed.stepBase !== undefined && round.ticket.branch === stashed.stepBase.branch && round.stepBase === undefined;
