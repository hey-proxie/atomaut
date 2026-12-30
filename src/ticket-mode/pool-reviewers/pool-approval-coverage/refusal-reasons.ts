// @ts-check
/**
 * The reasons a `deliberateRefusals` job's log gives for refusing, read once per job.
 *
 * THE BOARD READS THE REFUSAL'S REASON, NEVER THE CHECK'S NAME. A red `deliberateRefusals` is also a hold, a head that is not the branch tip, a tests-first refusal. `isOnlyApprovalRed` reads the log of the job, takes the reasons of its
 * `REFUSING to auto-arm` block, and answers true only when every one of them is `APPROVAL_NOT_COVERING_HEAD` by `reasonKind`, the classification `merge-guard` already owns, and no other check of the head is red or running (a check the branch
 * does not require and that failed holds nothing, as it does for `settled`). A log that cannot be read, or has no such block, is not approval-only.
 */
import { LOG_TIMESTAMP, withoutColour } from "../../../ci/ci-log-lines.ts";
import { reasonKind } from "../../../merge-guard/reason-kind.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log, messageOf } from "../../pool/pool-state.ts";
import { readAnswered, readMissed } from "../../repeated-reads/board-reads.ts";
import { BOARD_HOLD_REASON, REFUSAL_JOB } from "../held-review-checks.ts";
import { memoryOf } from "./board-memory.ts";
import type { OnNoAnswer } from "./refusal-reasons.types.ts";

/** The first line of the refusal block `merge-guard --ci-gate` prints: `REFUSING to auto-arm #<n>:`, one reason a line after it. */
const REFUSAL_HEADER = /^REFUSING to auto-arm #\S+:$/;

/** How long a log that could not be read waits before it is read again: the early pass looks every minute, and a log GitHub refuses (expired, forbidden) would be asked for at every look. */
const UNREAD_ASK_AGAIN_MS = 5 * 60_000;

/** The reason kind `merge-guard`'s `reasonKind` gives a refusal for an approval that does not cover the head. */
const APPROVAL_KIND = "APPROVAL_NOT_COVERING_HEAD";

/** Whether `reason` is a refusal for an approval that does not cover the head. PURE. */
const isApprovalReason = (reason: string): boolean => reasonKind(reason) === APPROVAL_KIND;

/** Whether `reasons` are at least one and all for approval coverage. PURE. */
export const isApprovalOnly = (reasons: readonly string[]): boolean => reasons.length > 0 && reasons.every(isApprovalReason);

/** Whether `reasons` are at least one and each is the board's hold or approval coverage. PURE. */
export const isHoldOrApprovalOnly = (reasons: readonly string[]): boolean => reasons.length > 0 && reasons.every((reason) => BOARD_HOLD_REASON.test(reason) || isApprovalReason(reason));

/**
 * The refusal reasons of the job at `detailsUrl`, read through the pool `ctx`; none when the log cannot be read. A log is read once per job and its reasons kept for the life of the process. A log that could not be read is not kept, and is asked
 * for again after {@link UNREAD_ASK_AGAIN_MS}.
  * @param context The pool context.
 */
export async function reasonsAt(context: PoolContext, detailsUrl: string): Promise<readonly string[]> {
  const { reasons, unreadAt } = memoryOf(context);
  const kept = reasons.get(detailsUrl);
  if (kept !== undefined) return kept;
  return context.now() - (unreadAt.get(detailsUrl) ?? -Infinity) < UNREAD_ASK_AGAIN_MS ? [] : readReasons(context, detailsUrl);
}

/**
 * The reasons of the log at `detailsUrl`, read now through the pool `ctx` and kept; none, noted as unread, when it cannot be read.
 * @param context The pool context.
 */
async function readReasons(context: PoolContext, detailsUrl: string): Promise<readonly string[]> {
  const { reasons, unreadAt } = memoryOf(context);
  const text = await readLog(context, detailsUrl);
  if (text === null) {
    unreadAt.set(detailsUrl, context.now());
    return [];
  }
  const read = refusalReasonsOf(text);
  reasons.set(detailsUrl, read);
  return read;
}

/**
 * The log behind `detailsUrl` as the pool `ctx`'s code host reads it, or null when the host could not read it (said in the board's log when it threw).
 * @param context The pool context.
 */
async function readLog(context: PoolContext, detailsUrl: string): Promise<string | null> {
  const key = `approval-log ${detailsUrl}`;
  const onNoAnswer = (why: string): void => readMissed(context, { key, service: "github", words: `the log of ${REFUSAL_JOB} on ${detailsUrl} could not be read (${why}), so whether only an approval holds it is not known; it is asked again`, undone: "a refusal for approval is not told from its job's log", everyMs: UNREAD_ASK_AGAIN_MS });
  try {
    return await answeredLog(context, detailsUrl, onNoAnswer);
  } catch (error) {
    log(`the log of ${REFUSAL_JOB} on ${detailsUrl} could not be read: ${messageOf(error)}`);
    return null;
  }
}

/** The log behind `detailsUrl`, with a read that gave text told to the rule of repeated reads. It asks the code host of `context`, which tells `onNoAnswer` of a read with no answer. */
async function answeredLog(context: PoolContext, detailsUrl: string, onNoAnswer: OnNoAnswer): Promise<string | null> {
  const text = await context.codeHost.readCheckLog(detailsUrl, { onNoAnswer });
  if (text !== null) readAnswered(context, `approval-log ${detailsUrl}`);
  return text;
}

/**
 * The reasons of the last `REFUSING to auto-arm` block of a `deliberateRefusals` job's `jobLog`, without the colour codes, the runner's timestamps or the `- ` that opens each; none when the log holds no such block. A reason runs over several lines,
 * and only its first starts with `- `, so a continuation line is never read as a reason. PURE.
 */
export function refusalReasonsOf(jobLog: string): string[] {
  const lines = withoutColour(jobLog).split("\n").map((line) => line.replace(LOG_TIMESTAMP, "").trim());
  const header = lines.map((line) => REFUSAL_HEADER.test(line)).lastIndexOf(true);
  return header === -1 ? [] : lines.slice(header + 1).filter((line) => line.startsWith("- ")).map((line) => line.slice(2));
}
