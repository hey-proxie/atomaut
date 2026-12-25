// @ts-check
/**
 * module: a check that runs far too long, as a pure state machine (HEY-278) -- what the board does next about it at one head: stop its run, wait for the run to end, rerun it once, or ask a worker. It reads no file, network or clock: `answer-overrun.ts` does what a step names
 *
 * ONE RERUN PER HEAD, WHATEVER IT WAS FOR. A head the board already reran at, for a red check or for an overrun, gets no other: a check that then runs too long is stopped and goes to the pull request's worker. The record of the head says so (`RerunRecord.overrun`),
 * so it holds over a restart of the board.
 */
import type { FailingCheck, PullFeedback, RunningCheck } from "../../plugins/contracts/code-host.ts";
import type { OverlongCheck, Overrun, RerunRecord } from "../board-view/check-rerun-record.types.ts";
import type { CheckHead } from "../board-view/view-types-and-filters.ts";
import { withoutKeys } from "../../lib/without-keys.ts";
import { checkNames, type CheckStep, MAX_REFUSALS, runIdOf, shortHead } from "../pr-state-machine/pr-state-machine.ts";

const MINUTE_MS = 60_000;

/** How many times its usual duration a check runs before it is too long. */
export const OVERRUN_FACTOR = 3;

/** The least a check runs before it is too long, whatever it usually takes: a slow runner makes a job of seconds take minutes. */
export const OVERRUN_FLOOR_MS = 10 * MINUTE_MS;

/** The fewest past durations that say what is usual. */
export const MIN_DURATIONS = 5;

/** How long a run may go on after the code host took its cancel before the card asks a person. */
export const STOP_WAIT_MS = 15 * MINUTE_MS;

/** The record of a head on which a check ran too long. */
export type OverrunHead = CheckHead & Readonly<{ rerun: RerunRecord & Readonly<{ overrun: Overrun }> }>;

/** The overrun the record `known` holds at `head`, or undefined when it holds none there. PURE. */
export const overrunAt = (known: CheckHead | undefined, head: string | null): Overrun | undefined => (head !== null && known?.head === head ? known.rerun?.overrun : undefined);

/** The record `known` when it holds an overrun at `head`, else undefined. PURE. */
export const overrunHead = (known: CheckHead | undefined, head: string | null): OverrunHead | undefined => (overrunAt(known, head) === undefined ? undefined : (known as OverrunHead));

/** The middle of `durations`, or null when there are fewer than {@link MIN_DURATIONS}, which say nothing. PURE. */
export function usualOf(durations: readonly number[]): number | null {
  if (durations.length < MIN_DURATIONS) return null;
  const sorted = [...durations].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Whether a check that has run for `ranMs` is late enough to ask how long it usually takes. PURE. */
export const isLate = (ranMs: number): boolean => ranMs > OVERRUN_FLOOR_MS;

/** Whether `ranMs` is too long for a check that usually takes `usualMs`. PURE. */
export const isOverlong = (ranMs: number, usualMs: number): boolean => isLate(ranMs) && ranMs > OVERRUN_FACTOR * usualMs;

/** A record of a rerun at time `at` with nothing to record as a flake. PURE. */
const bareRerun = (at: number): RerunRecord => ({ for: "code", at, candidates: [] });

/** The answers to a head's red checks that come after its rerun, or in place of one the code host refused. */
const AFTER_RERUN: ReadonlySet<CheckHead["step"]> = new Set(["rerun", "round", "named"]);

/** Whether `known` says `head` has had its one rerun. PURE. */
const hadItsRerun = (known: CheckHead, head: string): boolean => known.head === head && (AFTER_RERUN.has(known.step) || known.rerun !== undefined);

/** The checks found running too long at a head, and when (epoch milliseconds). */
export type OverrunFound = Readonly<{ head: string; overdue: readonly OverlongCheck[]; now: number }>;

/**
 * The record of a pull request once checks are `found` to run too long at a head, `known` being the one it had: their runs are to be stopped. At a head the board has not rerun at they are rerun after, and what ran too long is the flake if that passes; at any other the overrun is `final`. PURE.
 */
export function overrunFound(known: CheckHead | undefined, found: OverrunFound): OverrunHead {
  const { head, overdue, now } = found;
  if (known === undefined || !hadItsRerun(known, head)) {
    const candidates = overdue.map(({ name, detailsUrl }) => ({ test: `${name} ran too long`, check: name, run: detailsUrl }));
    return { head, step: "rerun", rerun: { for: "code", at: now, candidates, overrun: { stage: "stopping", checks: overdue, ...holdOf(known, head) } } };
  }
  const before: RerunRecord = withoutKeys(known.rerun ?? bareRerun(now), "passed");
  const first = before.overrun?.checks;
  return { head, step: "rerun", rerun: { ...before, overrun: { stage: "stopping", checks: overdue, final: true, ...(first === undefined ? {} : { first }), ...holdOf(known, head) } } };
}

/** The hold on checks red elsewhere that `known` is at `head`, or that an overrun there already set aside, as a part of an overrun's record. PURE. */
function holdOf(known: CheckHead | undefined, head: string): Pick<Overrun, "hold"> {
  const hold = known?.head === head && known.step === "not-ours" ? withoutKeys(known, "rerun") : overrunAt(known, head)?.hold;
  return hold === undefined ? {} : { hold };
}

/** What the board reads of a head while it stops a check there: the pull request's feedback, the clock, and whether a run of the workflow has not completed (`unread` before it asked). */
export type StopRead = Readonly<{ read: Pick<PullFeedback, "failing" | "failures" | "pendingRequired" | "running" | "cancelled">; now: number; busy: boolean | "unread" }>;

/**
 * What the board does next about a check it is stopping:
 * - `cancel`: ask the code host to stop its run; `ask-busy`: ask whether the run has ended;
 * - `wait`: not yet; `stuck`: the run goes on long after the code host took the cancel, so the card asks a person;
 * - `passed` or `failed`: the check ended by itself, and its result is the answer;
 * - `rerun`: rerun it, once; `round`: ask the worker.
 */
export type StopStep = "cancel" | "ask-busy" | "wait" | "stuck" | "passed" | "failed" | "rerun" | "round";

/** Whether `running` still holds one of `checks`, by the address of its job: a rerun's job has another. PURE. */
const isStillRunning = (checks: readonly OverlongCheck[], running: readonly RunningCheck[]): boolean =>
  checks.some(({ detailsUrl }) => running.some((run) => run.detailsUrl === detailsUrl));

/** THE TRANSITION OF THE CHECKS OF `overrun`, WHICH THE BOARD IS STOPPING, from what it has `seen`. PURE. */
export function stopStep(overrun: Overrun, seen: StopRead): StopStep {
  const { read, now, busy } = seen;
  const sinceStop = overrun.stoppedAt === undefined ? null : now - overrun.stoppedAt;
  const isRunning = isStillRunning(overrun.checks, read.running ?? []);
  if (isRunning && sinceStop === null) return (overrun.refused ?? 0) >= MAX_REFUSALS ? "wait" : "cancel";
  if (!isRunning && busy === "unread") return "ask-busy";
  if (isRunning || busy) return sinceStop !== null && sinceStop >= STOP_WAIT_MS ? "stuck" : "wait";
  return endedStep(overrun, read);
}

/** What the board does once the runs of `overrun` have ended, from what it `read`. PURE. */
function endedStep(overrun: Overrun, read: StopRead["read"]): StopStep {
  if (isGreen(read) && !wasCancelled(overrun, read)) return "passed";
  if (failedByItself(overrun, read)) return "failed";
  return overrun.final === true ? "round" : "rerun";
}

/** Whether a check of `overrun` failed instead of being cancelled, and something the board answers is red in `read`. PURE. */
const failedByItself = (overrun: Overrun, read: StopRead["read"]): boolean => read.failing.length > 0 && isAmongFailures(overrun, read);

/** Whether a check of `overrun` is red in `read`, also where nothing the board answers is: the pull request does not wait on such a check. PURE. */
export const isAmongFailures = (overrun: Overrun, read: Pick<PullFeedback, "failures">): boolean => read.failures.some(({ name }) => overrun.checks.some((check) => check.name === name));

/** Whether `read` says a check of `overrun` was cancelled, which a check that is not required shows nowhere else. PURE. */
export const wasCancelled = (overrun: Overrun, read: Pick<PullFeedback, "cancelled">): boolean => overrun.checks.some((check) => isCancelledIn(check, read.cancelled ?? []));

/** Whether `check` is among the `cancelled`, in its own workflow run: a rerun keeps the run's id, and a duplicate run of the same commit has another. PURE. */
const isCancelledIn = (check: OverlongCheck, cancelled: readonly FailingCheck[]): boolean =>
  cancelled.some(({ name, detailsUrl }) => name === check.name && detailsUrl !== null && runIdOf(detailsUrl) === runIdOf(check.detailsUrl));

/** Whether a run cancelled at a head is one the board leaves alone, by the `overrun` recorded there and what is `read`: it is stopping a check, or the check it stopped is still cancelled, which only its one rerun answers, or runs again. PURE. */
export const holdsCancelledRuns = (overrun: Overrun | undefined, read: Pick<PullFeedback, "cancelled" | "running">): boolean =>
  overrun !== undefined && (overrun.stage === "stopping" || read.cancelled === undefined || wasCancelled(overrun, read) || isRerunGoing(overrun, read.running ?? []));

/** The addresses of the checks of `overrun` that did not pass by what is `read`, or of all when it does not say: a run that ended well refuses a rerun. PURE. */
export function unpassedAddresses(overrun: Overrun, read: Pick<PullFeedback, "cancelled" | "failures">): string[] {
  const { checks } = overrun;
  const unpassed = checks.filter((check) => isCancelledIn(check, read.cancelled ?? []) || read.failures.some(({ name }) => name === check.name));
  return (unpassed.length === 0 ? checks : unpassed).map(({ detailsUrl }) => detailsUrl);
}

/** Whether `read` says nothing the pull request waits on is red, running or cancelled. PURE. */
const isGreen = (read: StopRead["read"]): boolean => read.failing.length === 0 && read.pendingRequired !== undefined && read.pendingRequired.length === 0;

/** Whether the rerun of a check of `overrun` is among the `running`, by its name: what the head shows red meanwhile is the attempt before. PURE. */
export const isRerunGoing = (overrun: Overrun, running: readonly RunningCheck[]): boolean => overrun.checks.some(({ name }) => running.some((run) => run.name === name));

/** `known` with `change` made to its overrun, and `note` as its card line. PURE. */
export const withOverrun = (known: OverrunHead, change: Partial<Overrun>, note: string): OverrunHead => ({ ...known, note, rerun: { ...known.rerun, overrun: { ...known.rerun.overrun, ...change } } });

/** The record of a head, from the one it `held`, whose overlong check ended by itself and holds nothing up: nothing to say on the card and no flake, and the overrun kept. PURE. */
export const endedByItself = (held: OverrunHead): CheckHead => ({ head: held.head, step: "rerun", rerun: { ...bareRerun(held.rerun.at), passed: true, overrun: { ...held.rerun.overrun, stage: "reran" } } });

/**
 * `answer` with what `known` says of the head's one rerun, when both are of one head, so every later record of the head says it was made: the overrun, and, on a hold, which has no place for it, that there was a rerun. An overrun `answer` has of its own is kept, with the hold it sets aside. An overrun on a hold sets none aside, since the hold is the record itself. `now` is the time of a rerun `answer` makes. PURE.
 */
export function carryOverrun(answer: CheckHead | null, known: CheckHead | undefined, now: number): CheckHead | null {
  if (answer === null || known === undefined || known.head !== answer.head) return answer;
  const overrun = answer.rerun?.overrun ?? overrunAt(known, answer.head);
  const isHold = answer.step === "not-ours";
  const before = known.rerun ?? bareRerun(now);
  if (overrun === undefined) return isHold && hadItsRerun(known, answer.head) ? { ...answer, rerun: before } : answer;
  const rerun = answer.rerun ?? (answer.step === "rerun" ? bareRerun(now) : before);
  return { ...answer, rerun: { ...rerun, overrun: { ...(isHold ? withoutKeys(overrun, "hold") : overrun), stage: "reran" } } };
}

/**
 * The record the red-check rules go on from after the overrun of `held`, by what is `read`: the hold it came on, or that `held` is, so a check red elsewhere is held and brought up to date from main as before; but the rerun once it has passed and that is still to be recorded. PURE.
 */
export function resumedFrom(held: OverrunHead, read: Pick<PullFeedback, "failing" | "failures" | "pendingRequired">): CheckHead {
  const { hold } = holdOf(held, held.head);
  if (hold === undefined || held.step === "round" || read.failing.length === 0) return held;
  const { rerun } = held;
  const isPassUnrecorded = isUnsettled(held) && read.pendingRequired?.length === 0 && !isAmongFailures(rerun.overrun, read);
  return isPassUnrecorded ? { head: held.head, step: "rerun", rerun: { ...rerun, overrun: { ...rerun.overrun, hold } } } : { ...hold, rerun };
}

/** Whether the rerun `held` records may still pass and be recorded as a flake. PURE. */
export const isUnsettled = (held: OverrunHead): boolean => held.rerun.passed !== true && held.rerun.candidates.length > 0;

/**
 * The record of a hold, `known`, once nothing fails at its head any more: that the head has had its one rerun, as a record of a rerun says it, and no hold, which would keep the branch from being brought up to date. PURE.
 */
export function withoutHold(known: CheckHead): CheckHead {
  const { head, rerun } = known;
  const saysMore = rerun !== undefined && (rerun.overrun !== undefined || rerun.candidates.length > 0);
  return { head, step: "rerun", ...(saysMore ? { rerun } : {}) };
}

/** The record of the round that asks the worker about the check of `held`: it has no note, since the card shows the round. PURE. */
export const roundOn = (held: OverrunHead): CheckHead => ({ ...withoutKeys(held, "note"), step: "round", rerun: { ...held.rerun, overrun: { ...held.rerun.overrun, stage: "reran" } } });

/**
 * `step` as the board may take it at `head`, whose record is `known`: where a check ran too long the head has had its one rerun, so the code's red checks go to the worker instead of a rerun, and checks the infrastructure failed are named for a person, as they are when a rerun for that fails again. PURE.
 */
export function withoutAnotherRerun(step: CheckStep, known: CheckHead | undefined, head: string): CheckStep {
  if (step.do !== "rerun" || overrunAt(known, head) === undefined) return step;
  const { own, infrastructure } = step;
  if (own.length > 0) return { do: "round", own, infrastructure, record: { head, step: "round" } };
  const note = `${checkNames(infrastructure)} failed on ${shortHead(head)} for an infrastructure reason after the one rerun the commit gets: a person decides`;
  return { do: "name", record: { head, step: "named", note } };
}
