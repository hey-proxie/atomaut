// @ts-check
/** What a watch of a pull request's red checks does: record a rerun's pass, wait, or read the logs or replies. */
import type { CheckHead } from "../../board-view/view-types-and-filters.ts";
import type { ChecksRead, CheckStep, HeadedRead, RerunningHead, WatchEvent } from "../red-check-transitions.types.ts";
import { isUnsettledRerun, NOTHING, shortHead } from "./head-records.ts";

/** The longest a red check that has others still running waits for its run to finish before the board reruns it anyway: GitHub reruns the failed jobs of a run only once the whole run has finished (A11-300). */
export const RERUN_WAIT_MS = 45 * 60_000;

/** How long after a rerun a failure that finished before it is read as the failure that was rerun, still on the check's page, and not as the rerun failing again: GitHub's read can lag the rerun by a few seconds. */
export const RERUN_SETTLE_MS = 5 * 60_000;

/**
 * Whether a check failed after the failure the head's record answers: after a round, or after a person's item that is over (its note is gone once the named failure went green). A record that does not say what it answered takes no failure as new. PURE.
 * @param known the record the board holds for the head
 * @param failedAt when the newest red check finished, or null when the host does not say
 */
const isNewFailure = (known: CheckHead, failedAt: number | null): boolean =>
  (known.step === "round" || (known.step === "named" && known.note === undefined)) && known.answeredTo !== undefined && failedAt !== null && failedAt > known.answeredTo;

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
 * What a watch of a pull request does first: its end, when it merged or was closed; nothing without a head; record a rerun's pass; else {@link afterPass}. PURE.
 * @param known the record the board holds for the pull request
 * @param event the watch's read of the pull request, the caller's clock, and whether a newer run of a failing check's workflow is going
 */
export function onWatch(known: CheckHead | undefined, event: WatchEvent): CheckStep {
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
