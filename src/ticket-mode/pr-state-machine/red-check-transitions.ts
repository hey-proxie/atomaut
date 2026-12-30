// @ts-check
/**
 * The transitions of a pull request's red checks (A11-154, A11-300): what the board does next, from what it read and when it read it. PURE: it reads no file, network or clock.
 */
import type { CheckHead } from "../board-view/view-types-and-filters.ts";
import type { CheckEvent, CheckStep, InfrastructureFailure, RedsAtHead, RefusedEvent, RerunStep, UnrelatedReplyEvent } from "./red-check-transitions.types.ts";
import { carriedReruns, checkNames, isAtRerunBound, isUnsettledRerun, named, NOTHING, reasons, RED_RERUNS_PER_HEAD, rerunRecord, rerunsAt, roundRecord, shortHead } from "./red-check-transitions/head-records.ts";
import { onWatch } from "./red-check-transitions/watch-step.ts";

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
    case "watch": { return onWatch(known, event); }
    case "logs": { return onLogs({ known, head: event.head, reds: event.reds, now: event.now, answeredTo: event.failedAt ?? event.now }); }
    case "unrelated-reply": { return onUnrelatedReply(known, event); }
    case "refused": { return onRefused(known, event); }
  }
}

/**
 * A rerun the code host refused: the code's own checks get their round as before A11-300; an infrastructure or a reply's rerun is named for a person, since asked again on every watch it would be refused for ever. PURE.
 * @param known the record the board holds for the pull request
 * @param event the refusal, with the rerun step the host refused and why
 */
function onRefused(known: CheckHead | undefined, event: RefusedEvent): CheckStep {
  const { head, rerun, why } = event;
  const { checks } = rerun;
  const answeredTo = event.failedAt ?? event.now;
  const extra = { answeredTo, ...carriedReruns(known, head) };
  if (rerun.for === "code") return { do: "round", own: rerun.own, infrastructure: rerun.infrastructure, record: roundRecord(known, head, answeredTo) };
  if (rerun.for === "reply") return named(head, `${checkNames(checks)} failed on ${shortHead(head)}, and the worker's reply says the failure is not from the change, but it could not be rerun (${why}): a person decides`, extra);
  return named(head, `${checkNames(checks)} failed on ${shortHead(head)} for an infrastructure reason (${reasons(checks)}) and could not be rerun (${why}): a person decides`, extra);
}

/**
 * A round's worker replied that its red checks are not its change's (A11-300): rerun them once, unless there are none or one has no job to rerun; at the head's rerun bound a person decides. PURE.
 * @param known the record the board holds for the pull request
 * @param event the reply, with the head the round was for and the red checks it calls unrelated
 */
function onUnrelatedReply(known: CheckHead | undefined, event: UnrelatedReplyEvent): CheckStep {
  const { head, checks, now } = event;
  if (checks.length === 0 || checks.some(({ detailsUrl }) => detailsUrl === null)) return NOTHING;
  if (isAtRerunBound(known, head)) return onReplyAtBound(known, event);
  const note = `Reran ${checkNames(checks)} on ${shortHead(head)}: the worker's reply says the failure is not from the change`;
  const record = { ...rerunRecord({ head, note, kind: "reply", at: now, checks: checks.filter(({ infrastructure }) => infrastructure === null) }), reruns: rerunsAt(known, head) + 1 };
  return { do: "rerun", for: "reply", checks, record, own: checks, infrastructure: [] };
}

/**
 * A reply that calls the red checks unrelated at a head that has had its reruns: a person decides. PURE.
 * @param known the record the board holds for the pull request
 * @param event the reply, with the head the round was for and the red checks it calls unrelated
 */
function onReplyAtBound(known: CheckHead | undefined, event: UnrelatedReplyEvent): CheckStep {
  const { head, checks, failedAt, now } = event;
  const note = `${checkNames(checks)} failed on ${shortHead(head)}, and the worker's reply says the failure is not from the change, but the commit has had its ${RED_RERUNS_PER_HEAD} reruns: a person decides`;
  return named(head, note, { answeredTo: failedAt ?? now, ...carriedReruns(known, head) });
}

/**
 * The red checks of a head once their logs are read. A rerun still under way keeps its record: it is not replaced by a hold or an infrastructure rerun, which would forget what to record if the rerun passes. PURE.
 * @param options the logs' parts
 */
function onLogs(options: RedsAtHead): CheckStep {
  const { known, head, reds, answeredTo } = options;
  const { own, infrastructure, outside } = reds;
  if (own.length > 0) return onOwn(options);
  if (infrastructure.length === 0 && isUnsettledRerun(known, head)) return { do: "wait", reason: `the rerun of ${known.rerun.candidates.map(({ check }) => check).join(", ")} at ${shortHead(head)} is still under way` };
  if (infrastructure.length === 0 && outside > 0) return { do: "hold" };
  return onInfrastructure(known, { head, checks: infrastructure, answeredTo });
}

/**
 * The code's own red checks at a head (A11-300): rerun once before any worker is asked, unless one has no job to rerun, the head's last answer is a rerun or it is at its rerun bound; red again after a rerun the worker's reply asked for, a person decides; else a round. PURE.
 * @param options the reds' parts
 */
function onOwn(options: RedsAtHead): CheckStep {
  const { known, head, reds, answeredTo } = options;
  const { own, infrastructure } = reds;
  const reran = known?.head === head && known.step === "rerun" ? known : undefined;
  if (reran === undefined && !isAtRerunBound(known, head) && own.every(({ detailsUrl }) => detailsUrl !== null)) return codeRerun(options);
  if (reran?.rerun?.for === "reply") return named(head, `${checkNames(own)} failed again on ${shortHead(head)} after a rerun the worker's reply asked for: a person decides`, { redAgain: own.map(({ name }) => name), answeredTo, ...carriedReruns(known, head) });
  return { do: "round", own, infrastructure, record: roundRecord(known, head, answeredTo) };
}

/**
 * The rerun of the code's own red checks before a worker is asked, counted at the head. PURE.
 * @param options the reds' parts
 */
function codeRerun(options: RedsAtHead): CheckStep {
  const { known, head, reds, now } = options;
  const { own, infrastructure } = reds;
  const note = `Reran ${checkNames(own)} on ${shortHead(head)} before asking a worker: a worker is asked only if ${own.length === 1 ? "it fails" : "they fail"} again`;
  const record = { ...rerunRecord({ head, note, kind: "code", at: now, checks: own }), reruns: rerunsAt(known, head) + 1 };
  return { do: "rerun", for: "code", checks: [...own, ...infrastructure], record, own, infrastructure };
}

/**
 * Checks that failed for an infrastructure reason and no check of the code's (A11-154): rerun once; red again after an infrastructure rerun at the same head, or at the head's rerun bound, a person decides. PURE.
 * @param known the record the board holds for the pull request
 * @param failed the head the checks failed at, those that failed for an infrastructure reason, and the failure a record of them answers
 */
function onInfrastructure(known: CheckHead | undefined, failed: InfrastructureFailure): CheckStep {
  const { head, checks, answeredTo } = failed;
  const isRerunForIt = known?.head === head && known.step === "rerun" && known.rerun === undefined;
  if (isRerunForIt || isAtRerunBound(known, head)) return named(head, `${checkNames(checks)} failed again on ${shortHead(head)} after a rerun (${reasons(checks)}): a person decides`, { answeredTo, ...carriedReruns(known, head) });
  const note = `Reran ${checkNames(checks)} on ${shortHead(head)}: ${reasons(checks)}`;
  return { do: "rerun", for: "infrastructure", checks, record: { head, step: "rerun", note, reruns: rerunsAt(known, head) + 1 }, own: [], infrastructure: checks };
}
