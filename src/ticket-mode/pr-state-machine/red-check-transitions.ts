// @ts-check
/**
 * The transitions of a pull request's red checks (A11-154, A11-300): what the board does next, from what it read and when it read it. PURE: it reads no file, network or clock.
 */
import type { FlakeCandidate } from "../board-view/check-rerun-record.types.ts";
import type { CheckHead } from "../board-view/view-types-and-filters.ts";
import { failedTestOf } from "./failure-words.ts";
import type { CheckEvent, ChecksRead, CheckStep, HeadedRead, InfrastructureFailure, NotedHead, ReadCheck, RedsAtHead, RefusedEvent, RerunningHead, RerunReason, RerunRecordOptions, RerunStep, UnrelatedReplyEvent, WatchEvent } from "./red-check-transitions.types.ts";

/** The longest a red check that has others still running waits for its run to finish before the board reruns it anyway: GitHub reruns the failed jobs of a run only once the whole run has finished (A11-300). */
export const RERUN_WAIT_MS = 45 * 60_000;

/** How long after a rerun a failure that finished before it is read as the failure that was rerun, still on the check's page, and not as the rerun failing again: GitHub's read can lag the rerun by a few seconds. */
export const RERUN_SETTLE_MS = 5 * 60_000;

/** The reasons a red check is rerun for at one head: the code failed it, the worker's reply says it is not the change's, or the infrastructure failed it. */
export const RERUN_REASONS = ["code", "reply", "infrastructure"] as const satisfies readonly RerunReason[];

/**
 * The most reruns of one red check at one head, as many as there are reasons: the property tests of `pr-state-machine.test.ts` hold every random sequence to it. A head's record keeps only its last answer, so it counts the reruns made at the head (`CheckHead.reruns`): a failure newer than the one a round answered is rerun again only under this.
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

/** The reruns the board has made at `head`, by the record `known` it holds. PURE. */
const rerunsAt = (known: CheckHead | undefined, head: string): number => (known?.head === head ? known.reruns ?? 0 : 0);

const isAtRerunBound = (known: CheckHead | undefined, head: string): boolean => rerunsAt(known, head) >= RED_RERUNS_PER_HEAD;

/** The rerun count of `head` by its record `known`, as a part of a later record of the head. PURE. */
const carriedReruns = (known: CheckHead | undefined, head: string): Pick<CheckHead, "reruns"> => (rerunsAt(known, head) === 0 ? {} : { reruns: rerunsAt(known, head) });

/**
 * A round's record, which says which failure it answers: a later one at the head is new (HEY-583). PURE.
 * @param known the record the board holds for the pull request
 * @param head the head the round is for
 * @param answeredTo when the newest failure the round answers finished, or when the round was decided
 */
const roundRecord = (known: CheckHead | undefined, head: string, answeredTo: number): CheckHead => ({ head, step: "round", answeredTo, ...carriedReruns(known, head) });

/**
 * Whether a check failed after the failure the head's record answers: after a round, or after a person's item that is over (its note is gone once the named failure went green). A record that does not say what it answered takes no failure as new. PURE.
 * @param known the record the board holds for the head
 * @param failedAt when the newest red check finished, or null when the host does not say
 */
const isNewFailure = (known: CheckHead, failedAt: number | null): boolean =>
  (known.step === "round" || (known.step === "named" && known.note === undefined)) && known.answeredTo !== undefined && failedAt !== null && failedAt > known.answeredTo;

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
const named = (head: string, note: string, extra: Partial<CheckHead>): CheckStep => ({ do: "name", record: { head, step: "named", note, ...extra } });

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

/**
 * What a watch of a pull request does first: its end, when it merged or was closed; nothing without a head; record a rerun's pass; else {@link afterPass}. PURE.
 * @param known the record the board holds for the pull request
 * @param event the watch's read of the pull request, the caller's clock, and whether a newer run of a failing check's workflow is going
 */
function onWatch(known: CheckHead | undefined, event: WatchEvent): CheckStep {
  const { read, now, busy } = event;
  const { head, state } = read;
  if (state === "merged" || state === "closed") return { do: "end", as: state };
  if (head === null) return NOTHING;
  const answered = afterPass(known, { ...read, head }, now);
  const rest = busy === true ? heldForNewerRun(answered, { ...read, head }, now) : answered;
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
 * The step while a newer run of a failing check's workflow is going at the head (HEY-583): no log or reply is read, since a rerun would cancel that run, which may answer the check itself. A wait that ends {@link RERUN_WAIT_MS} after the failure, so a run that hangs cannot hide it; a failure with no time is not held. PURE.
 * @param step the step the watch would take were the head quiet
 * @param read the watch's read of the pull request, at its head
 * @param now the caller's clock
 */
function heldForNewerRun(step: CheckStep, read: HeadedRead, now: number): CheckStep {
  const isAnswering = step.do === "read-logs" || step.do === "read-replies";
  if (!isAnswering || read.failedAt === null || now - read.failedAt >= RERUN_WAIT_MS) return step;
  return { do: "wait", reason: `${read.failing.join(", ")} failed at ${shortHead(read.head)} while a newer run of its workflow is going: answered once that run ends` };
}

/** Whether the record `known` of a head already answers what is red there: it is neither a rerun nor a hold, and nothing has failed since (`failedAt`). PURE. */
const isAnswered = (known: CheckHead, failedAt: number | null): boolean => known.step !== "rerun" && known.step !== "not-ours" && !isNewFailure(known, failedAt);

/**
 * What a watch does once no rerun pass is to be recorded: nothing when nothing is red or the head is answered and nothing has failed since, a wait while the run or the rerun is not done, the replies at a round's end, else the logs. A round that ended with its checks still red may have a reply that says the failure is not the change's, so the replies are read then. The failed jobs of a run are rerun only once the run has finished, so a head not answered yet waits for its running checks before any log is read. PURE.
 * @param known the record the board holds for the pull request
 * @param read the watch's read of the pull request, at its head
 * @param now the caller's clock
 */
function afterPass(known: CheckHead | undefined, read: HeadedRead, now: number): CheckStep {
  if (read.failing.length === 0) return NOTHING;
  const isAtHead = known?.head === read.head;
  const isReran = isAtHead && known.step === "rerun";
  const isLooked = isAtHead && known.step === "not-ours";
  if (isAtHead && isAnswered(known, read.failedAt)) return known.step === "round" ? { do: "read-replies" } : NOTHING;
  if (isReran && isStillTheRerunFailure(known, read, now)) return { do: "wait", reason: `the rerun at ${shortHead(read.head)} has not replaced the failure it reran on the code host yet` };
  if (!isReran && !isLooked && isRunStillGoing(read, now)) return { do: "wait", reason: `${read.failing.join(", ")} failed at ${shortHead(read.head)} while the run's other checks are still running: the failed jobs are rerun once it finishes` };
  return { do: "read-logs", reran: isReran ? known : undefined };
}
