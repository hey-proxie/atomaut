// @ts-check
/**
 * The transitions of a pull request's red checks (A11-154, A11-300): what the board does next, from what it read and when it read it. PURE: it reads no file, network or clock.
 */
import type { FlakeCandidate } from "../board-view/check-rerun-record.types.ts";
import type { CheckHead } from "../board-view/view-types-and-filters.ts";
import { failedTestOf } from "./failure-words.ts";
import type { CheckEvent, ChecksRead, CheckStep, HeadedRead, NotedHead, ReadCheck, RedsAtHead, RerunningHead,RerunReason, RerunRecordOptions, RerunStep } from "./red-check-transitions.types.ts";

/** The longest a red check that has others still running waits for its run to finish before the board reruns it anyway: GitHub reruns the failed jobs of a run only once the whole run has finished (A11-300). */
export const RERUN_WAIT_MS = 45 * 60_000;

/** How long after a rerun a failure that finished before it is read as the failure that was rerun, still on the check's page, and not as the rerun failing again: GitHub's read can lag the rerun by a few seconds. */
export const RERUN_SETTLE_MS = 5 * 60_000;

/** The reasons a red check is rerun for at one head: the code failed it, the worker's reply says it is not the change's, or the infrastructure failed it. */
export const RERUN_REASONS = ["code", "reply", "infrastructure"] as const satisfies readonly RerunReason[];

/**
 * The most reruns of one red check at one head, as many as there are reasons: the property tests of `pr-state-machine.test.ts` hold every random sequence to it. A head's record keeps only its last answer, so an infrastructure rerun can come again after the rerun a reply asked for, but a round's replies are read once for a head (`PoolContext.repliesRead`).
 */
export const RED_RERUNS_PER_HEAD = RERUN_REASONS.length;

/** The characters of a head the card names, as GitHub's own short form does. */
const HEAD_CHARS = 8;

/**
 * A head as the card names it. PURE.
 * @param head the head's full commit id
 */
export const shortHead = (head: string): string => head.slice(0, HEAD_CHARS);

/**
 * The names of checks, as a note lists them. PURE.
 * @param checks the checks whose names are listed
 */
export const checkNames = (checks: readonly Pick<ReadCheck, "name">[]): string => checks.map((check) => check.name).join(", ");

const reasons = (checks: readonly ReadCheck[]): string => [...new Set(checks.map((check) => check.infrastructure))].join(" and ");

const NOTHING: CheckStep = { do: "nothing" };

/**
 * Whether a record is the rerun of the code's own checks at `head`, which has not yet come out green and been recorded. PURE.
 * @param known the record the board holds for the pull request
 * @param head the head the watch read, or null
 */
export const isUnsettledRerun = (known: CheckHead | undefined, head: string | null): known is RerunningHead =>
  known?.step === "rerun" && known.head === head && known.rerun !== undefined && known.rerun.passed !== true && known.rerun.candidates.length > 0;

/**
 * Whether none of a rerun's checks is red or running now: the host says which required checks are running, and says none, and none of the rerun's checks is among the failures. PURE.
 * @param record the rerun's record
 * @param read the watch's read of the pull request
 */
const isRerunCameOutGreen = (record: RerunningHead["rerun"], read: ChecksRead): boolean =>
  read.pendingRequired !== undefined && read.pendingRequired.length === 0 && record.candidates.every(({ check }) => read.failures.every(({ name }) => name !== check));

/**
 * Whether the pull request has checks still running, and the failure is recent enough to wait for them: the failed jobs of a run can be rerun only once the run has finished. A failure with no time is not waited for. PURE.
 * @param read the watch's read of the pull request
 * @param now the caller's clock
 */
const isRunStillGoing = (read: ChecksRead, now: number): boolean => (read.pendingRequired ?? []).length > 0 && read.failedAt !== null && now - read.failedAt < RERUN_WAIT_MS;

/**
 * Whether a rerun's red check is still the failure that was rerun, not yet replaced on the host by the rerun's own run (A11-300): it finished before the rerun, shortly after it. PURE.
 * @param known the record the board holds for the head
 * @param read the watch's read of the pull request
 * @param now the caller's clock
 */
const isStillTheRerunFailure = (known: CheckHead | undefined, read: ChecksRead, now: number): boolean =>
  known?.rerun !== undefined && read.failedAt !== null && read.failedAt <= known.rerun.at && now - known.rerun.at < RERUN_SETTLE_MS;

/**
 * The flake candidates of the checks a rerun is for: the test or step that failed in each, and the run it failed in. PURE.
 * @param checks the red checks the rerun is for
 */
const candidatesOf = (checks: readonly ReadCheck[]): FlakeCandidate[] =>
  checks.flatMap((check) => (check.detailsUrl === null ? [] : { test: failedTestOf(check), check: check.name, run: check.detailsUrl }));

/**
 * The record of a rerun of the code's own red checks (A11-300), with what failed kept for the flake log. PURE.
 * @param options the rerun's parts
 * @param options.head the head the rerun is at
 * @param options.note the card's line for the rerun
 * @param options.kind why the checks are rerun: the code's own failure, or a reply's
 * @param options.at when the rerun was decided
 * @param options.checks the red checks rerun, with what failed in each
 */
const rerunRecord = (options: RerunRecordOptions): NotedHead => {
  const { head, note, kind, at, checks } = options;
  return { head, step: "rerun", note, rerun: { for: kind, at, candidates: candidatesOf(checks) } };
};

/**
 * A step that names a person, with the record that says why. PURE.
 * @param head the head the step is at
 * @param note the card's line for the head
 * @param extra the record's fields beyond the head and the note
 */
const named = (head: string, note: string, extra: Partial<CheckHead> = {}): CheckStep => ({ do: "name", record: { head, step: "named", note, ...extra } });

/**
 * The rerun step once the code host has taken it, `now` being the time the board read then: the rerun a worker's reply asked for is stamped with it (A11-300), so a failure the host reports from while it was being made is still the one
 * that was rerun; the code's own rerun keeps the time it was decided at, read before it was made, and an infrastructure rerun has no time. PURE.
 * @param step the rerun step the code host was asked to make
 * @param now the time the board read when the host took it
 */
export function takenRerun(step: RerunStep, now: number): RerunStep {
  const { record } = step;
  return step.for === "reply" && record.rerun !== undefined ? { ...step, record: { ...record, rerun: { ...record.rerun, at: now } } } : step;
}

/**
 * THE TRANSITION OF A PULL REQUEST'S RED CHECKS (A11-154, A11-300). `known` is the record the board holds for the pull request; `event` is what it found. The step says what to do next; a step that reads or reruns is answered by
 * the next event. PURE: it reads no file, network or clock.
 * @param known the record the board holds for the pull request
 * @param event what the board found
 */
export function checkStep(known: CheckHead | undefined, event: CheckEvent): CheckStep {
  switch (event.on) {
    case "watch": { return onWatch(known, event.read, event.now);
    }
    case "logs": { return onLogs({ known, head: event.head, reds: event.reds, now: event.now });
    }
    case "unrelated-reply": { return onUnrelatedReply(event.head, event.checks, event.now);
    }
    case "refused": { return onRefused(event.head, event.rerun, event.why);
    }
  }
}

/**
 * A rerun the code host refused: the code's own checks get their round as before A11-300; an infrastructure or a reply's rerun is named for a person, since asked again on every watch it would be refused for ever. PURE.
 * @param head the head the rerun was for
 * @param rerun the rerun step the host refused
 * @param why why the host refused it
 */
function onRefused(head: string, rerun: RerunStep, why: string): CheckStep {
  const { checks } = rerun;
  if (rerun.for === "code") return { do: "round", own: rerun.own, infrastructure: rerun.infrastructure, record: { head, step: "round" } };
  if (rerun.for === "reply") return named(head, `${checkNames(checks)} failed on ${shortHead(head)}, and the worker's reply says the failure is not from the change, but it could not be rerun (${why}): a person decides`);
  return named(head, `${checkNames(checks)} failed on ${shortHead(head)} for an infrastructure reason (${reasons(checks)}) and could not be rerun (${why}): a person decides`);
}

/**
 * A round's worker replied that its red checks are not its change's (A11-300): rerun them once, unless there are none or one has no job to rerun. PURE.
 * @param head the head the round was for
 * @param checks the red checks the reply calls unrelated
 * @param now the caller's clock
 */
function onUnrelatedReply(head: string, checks: readonly ReadCheck[], now: number): CheckStep {
  if (checks.length === 0 || checks.some(({ detailsUrl }) => detailsUrl === null)) return NOTHING;
  const note = `Reran ${checkNames(checks)} on ${shortHead(head)}: the worker's reply says the failure is not from the change`;
  return { do: "rerun", for: "reply", checks, record: rerunRecord({ head, note, kind: "reply", at: now, checks: checks.filter(({ infrastructure }) => infrastructure === null) }), own: checks, infrastructure: [] };
}

/**
 * The red checks of a head once their logs are read. A rerun still under way keeps its record: it is not replaced by a hold or an infrastructure rerun, which would forget what to record if the rerun passes. PURE.
 * @param options the logs' parts
 */
function onLogs(options: RedsAtHead): CheckStep {
  const { known, head, reds, now } = options;
  const { own, infrastructure, outside } = reds;
  if (own.length > 0) return onOwn({ known, head, reds, now });
  if (infrastructure.length === 0 && isUnsettledRerun(known, head)) return { do: "wait", reason: `the rerun of ${known.rerun.candidates.map(({ check }) => check).join(", ")} at ${shortHead(head)} is still under way` };
  if (infrastructure.length === 0 && outside > 0) return { do: "hold" };
  return onInfrastructure(known, head, infrastructure);
}

/**
 * The code's own red checks at a head (A11-300): rerun once before any worker is asked, unless one has no job to rerun or the head was rerun at already; red again after a rerun the worker's reply asked for, a person decides; else a round. PURE.
 * @param options the reds' parts
 */
function onOwn(options: RedsAtHead): CheckStep {
  const { known, head, reds, now } = options;
  const { own, infrastructure } = reds;
  const reran = known?.head === head && known.step === "rerun" ? known : undefined;
  if (reran === undefined && own.every(({ detailsUrl }) => detailsUrl !== null)) {
    const note = `Reran ${checkNames(own)} on ${shortHead(head)} before asking a worker: a worker is asked only if ${own.length === 1 ? "it fails" : "they fail"} again`;
    return { do: "rerun", for: "code", checks: [...own, ...infrastructure], record: rerunRecord({ head, note, kind: "code", at: now, checks: own }), own, infrastructure };
  }
  if (reran?.rerun?.for === "reply") return named(head, `${checkNames(own)} failed again on ${shortHead(head)} after a rerun the worker's reply asked for: a person decides`, { redAgain: own.map(({ name }) => name) });
  return { do: "round", own, infrastructure, record: { head, step: "round" } };
}

/**
 * Checks that failed for an infrastructure reason and no check of the code's (A11-154): rerun once; red again after an infrastructure rerun at the same head, a person decides. PURE.
 * @param known the record the board holds for the pull request
 * @param head the head the checks failed at
 * @param checks the checks that failed for an infrastructure reason
 */
function onInfrastructure(known: CheckHead | undefined, head: string, checks: readonly ReadCheck[]): CheckStep {
  const isRerunForIt = known?.head === head && known.step === "rerun" && known.rerun === undefined;
  if (isRerunForIt) return named(head, `${checkNames(checks)} failed again on ${shortHead(head)} after a rerun (${reasons(checks)}): a person decides`);
  const note = `Reran ${checkNames(checks)} on ${shortHead(head)}: ${reasons(checks)}`;
  return { do: "rerun", for: "infrastructure", checks, record: { head, step: "rerun", note }, own: [], infrastructure: checks };
}

/**
 * What a watch of a pull request does first: its end, when it merged or was closed; nothing without a head; record a rerun's pass; else {@link afterPass}. PURE.
 * @param known the record the board holds for the pull request
 * @param read the watch's read of the pull request
 * @param now the caller's clock
 */
function onWatch(known: CheckHead | undefined, read: ChecksRead, now: number): CheckStep {
  const { head, state } = read;
  if (state === "merged" || state === "closed") return { do: "end", as: state };
  if (head === null) return NOTHING;
  const rest = afterPass(known, { ...read, head }, now);
  return passOnRerun(known, read, rest) ?? rest;
}

/**
 * THE PASS ON A RERUN (A11-300): the record that says the rerun of the code's checks passed and was recorded as a flake, or null when the head's record is no such rerun or it has not come out green. PURE.
 * @param known the record the board holds for the pull request
 * @param read the watch's read of the pull request
 * @param otherwise the step to take when no pass is recorded
 */
function passOnRerun(known: CheckHead | undefined, read: ChecksRead, otherwise: CheckStep): CheckStep | null {
  if (!isUnsettledRerun(known, read.head) || !isRerunCameOutGreen(known.rerun, read)) return null;
  const note = `${known.rerun.candidates.map(({ check }) => check).join(", ")} failed on ${shortHead(known.head)} and passed on rerun: recorded as a flake`;
  return { do: "record-pass", record: { ...known, note, rerun: { ...known.rerun, passed: true } }, flakes: known.rerun.candidates, otherwise };
}

/**
 * What a watch does once no rerun pass is to be recorded: nothing when nothing is red or the head is answered, a wait while the run or the rerun is not done, the replies at a round's end, else the logs. A round that ended with its checks still red may have a reply that says the failure is not the change's, so the replies are read then. The failed jobs of a run are rerun only once the run has finished, so a head not answered yet waits for its running checks before any log is read. PURE.
 * @param known the record the board holds for the pull request
 * @param read the watch's read of the pull request, at its head
 * @param now the caller's clock
 */
function afterPass(known: CheckHead | undefined, read: HeadedRead, now: number): CheckStep {
  if (read.failing.length === 0) return NOTHING;
  const isAtHead = known?.head === read.head;
  const isReran = isAtHead && known.step === "rerun";
  const isLooked = isAtHead && known.step === "not-ours";
  if (isAtHead && !isReran && !isLooked) return known.step === "round" ? { do: "read-replies" } : NOTHING;
  if (isReran && isStillTheRerunFailure(known, read, now)) return { do: "wait", reason: `the rerun at ${shortHead(read.head)} has not replaced the failure it reran on the code host yet` };
  if (!isReran && !isLooked && isRunStillGoing(read, now)) return { do: "wait", reason: `${read.failing.join(", ")} failed at ${shortHead(read.head)} while the run's other checks are still running: the failed jobs are rerun once it finishes` };
  return { do: "read-logs", reran: isReran ? known : undefined };
}
