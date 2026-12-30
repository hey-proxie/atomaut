// @ts-check
/** The record a head keeps: the answer that holds it, what it says of the head and what it carries on. */
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import type { QueueHead } from "../../board-view/queue-head.types.ts";
import type { QueuePull, QueueRound, QueueStep, Step } from "../merge-queue-types.types.ts";

/**
 * The answer that holds `record`, with what the log says. PURE.
 * @param record the record the entry should hold for the pull request
 * @param say the lines the log says first
 * @param round the round to brief, if one is due
 */
export const answer = (record: QueueHead | undefined, say: readonly string[] = [], round?: QueueRound): Step<"answer"> => ({ do: "answer", record, ...(say.length > 0 && { say }), ...(round !== undefined && { round }) });

/**
 * `step` with `lines` said before it. PURE.
 * @param lines the lines the log says first
 * @param step the step that follows them
 */
export const sayingFirst = (lines: readonly string[], step: QueueStep): QueueStep => (lines.length === 0 ? step : { ...step, say: [...lines, ...(step.say ?? [])] });

/**
 * Whether the pull request is approved at its head as the host says: the newest verdict on the head approves and GitHub's decision does not ask for another. The verdict is anyone's but the workers' own, the board's reviewer
 * included (A11-397): `isApprovedAtHead` leaves the reviewer out, so that its approval is no person's answer to the worker's feedback, and a pull request only the reviewer approved would never be armed again. A newest verdict
 * that asks for changes refuses it, whoever wrote it, as the card and the wait on a pull request read it. PURE.
 * @param read the pull request's read from the code host
 * @param read.approvedAtHead whether a verdict at the head approves it, the board's reviewer aside
 * @param read.verdictAtHead the newest verdict at the head
 * @param read.reviewDecision the code host's review decision for the pull request
 */
export const isApprovedAtHead = ({ approvedAtHead: approved, verdictAtHead, reviewDecision }: QueuePull["read"]): boolean =>
  (approved || verdictAtHead === "approved") && verdictAtHead !== "changes-requested" && (reviewDecision ?? "approved") === "approved";

/**
 * Whether a round was started at the record's head: a record written before A11-295 is a round when it says so and names its jobs. PURE.
 * @param record the record the entry holds for the head
 */
export const hasStartedRound = (record: QueueHead): boolean => record.roundStarted === true || (record.step === "round" && record.jobs !== undefined);

/**
 * Whether the record only names a removal for another reason: it has no failed job, so no round was ever owed for it. PURE.
 * @param record the record the entry holds for the head
 */
export const isNamedOnly = (record: QueueHead): boolean => record.step === "named" && record.jobs === undefined;

/**
 * The re-arms and the rerun a record carries to the next answer at its head. PURE.
 * @param prior the record the head had before, if any
 */
export const carriedFrom = (prior: QueueHead | undefined): Pick<QueueHead, "rearms" | "retried"> => {
  const rearms = prior?.rearms ?? 0;
  return { ...(rearms !== 0 && { rearms }), ...(prior?.retried === true && { retried: true }) };
};

/**
 * Whether the card shows nothing for a record: it is no round, and its line was cleared when the pull request went back in the queue. PURE.
 * @param record the record the entry holds for the head
 */
export const isShowingNothing = (record: QueueHead): boolean => record.note === undefined && record.step !== "round";

/**
 * `record` without the line the card shows, and without an ask the arm bot refused: the pull request is in the queue. A rerun still to be judged is given up (A11-371): the pull request is queued, and the rerun was made for this head. PURE.
 * @param record the record the entry holds for the head
 */
export function withoutNote(record: QueueHead): QueueHead {
  const rest = withoutKeys(record, "note", "refused", "retry", "rearmAskedAt");
  return record.step === "retrying" ? { ...rest, step: "rearmed" } : rest;
}
