// @ts-check
/**
 * What one look at a reviewer's progress means (HEY-260). PURE: of the head's record, the look and the time.
 *
 * A reviewer is stalled when a provider error is on the screen at every look for {@link ERROR_CONFIRM_MS}, or it has said nothing new for {@link QUIET_MS}, whatever its status. Stalled, it is continued, up to
 * {@link MAX_CONTINUES} times a head, {@link CONTINUE_SPACING_MS} apart; stalled after those, it is replaced; a replacement that stalls is reported and left. A continue does not start the stall's own clock over.
 * A look `limited` by a usage limit (HEY-397) is replaced at once, with no continue: nothing a continue says brings the limit back.
 */
import { withoutKeys } from "../../lib/without-keys.ts";
import type { ReviewerProgress } from "../../plugins/contracts/reviewer.types.ts";
import type { StallRecord } from "./record.ts";

const MINUTE_MS = 60_000;

/** Codex retries by itself, so an error must last this long before the reviewer is interrupted. */
export const ERROR_CONFIRM_MS = 2 * MINUTE_MS;
/** The ticket's limit for no new output. */
export const QUIET_MS = 10 * MINUTE_MS;
/** The most continues a head's reviewer is sent before it is replaced (the Owner's Decision on HEY-260, 2026-12-22). */
export const MAX_CONTINUES = 3;
/** The least between two continues, and between the last one and the replacement. */
export const CONTINUE_SPACING_MS = 5 * MINUTE_MS;
/** The limit while a continued reviewer has said nothing since. */
export const QUIET_AFTER_NUDGE_MS = 5 * MINUTE_MS;
/** A stall not recovered this long after it began is reported: with a look a minute, within the ticket's 20 minutes. */
export const ALERT_MS = 18 * MINUTE_MS;

export type Decision = Readonly<{ record: StallRecord; action: "none" | "nudge" | "replace" }>;

type Seen = Exclude<ReviewerProgress, { unread: string }>;

/**
 * What the look means.
 *
 * @param record the head's record
 * @param look what the reviewer shows, null when there is none to judge
 * @param now the time of the look
 */
export function decide(record: StallRecord, look: ReviewerProgress | null, now: number): Decision {
  if (look === null) return leftAs(withoutClocks(record));
  if ("unread" in look) return leftAs(record);
  if (look.limited === true) return cutOff(record, look, now);
  if (look.idle === true && look.error === null) return leftAs(recovered(record));
  if (record.output === undefined || record.rebase === true) return leftAs(baseline(record, look, now));
  if (look.output !== record.output) return leftAs(baseline(recovered(record), look, now));
  return judge(seenAgain(record, look, now), now);
}

const leftAs = (record: StallRecord): Decision => ({ record, action: "none" });

/** The review a usage limit cut off, as `look` shows it at `now`, is started again once, whole; a head `record` says was already replaced is reported and left. PURE. */
function cutOff(record: StallRecord, look: Seen, now: number): Decision {
  const stalled: StallRecord = { ...record, stalledAt: record.stalledAt ?? now, ...(look.error === null ? {} : { error: look.error, errorAt: now }) };
  if (record.replacedAt !== undefined) return leftAs({ ...stalled, failed: stalled.failed ?? "the replacement stopped on a usage limit" });
  return { record: stalled, action: "replace" };
}

/** `record` with its clocks dropped, since there is no reviewer to judge and they start over with the next one; what was done for the head is kept, so a stall under way is still reported. PURE. */
const withoutClocks = (record: StallRecord): StallRecord => withoutKeys(record, "output", "outputAt", "errorAt", "rebase");

/** `record` once the reviewer is heard from again: no stall, and no failure to report. PURE. */
const recovered = (record: StallRecord): StallRecord => withoutKeys(withoutClocks(record), "stalledAt", "failed", "error");

/** The first `look` at a reviewer, or the first after the board's own message, kept on `record` at `now`. PURE. */
function baseline(record: StallRecord, look: Seen, now: number): StallRecord {
  return { ...withoutClocks(record), output: look.output, outputAt: now, ...(look.error === null ? {} : { errorAt: now, error: look.error }) };
}

/** `record` with what a later `look` at `now`, showing nothing new, adds. PURE. */
function seenAgain(record: StallRecord, look: Seen, now: number): StallRecord {
  const error = look.error === null ? {} : { errorAt: record.errorAt ?? now, error: look.error };
  return { ...withoutKeys(record, "errorAt"), ...error };
}

function judge(record: StallRecord, now: number): Decision {
  const began = stallBegan(record, now);
  if (began === null) return leftAs(record);
  const stalled: StallRecord = { ...record, stalledAt: record.stalledAt ?? began };
  if (stalled.replacedAt !== undefined) return leftAs({ ...stalled, failed: stalled.failed ?? "the replacement stalled too" });
  return { record: stalled, action: nextAction(stalled, now) };
}

/** What a stalled reviewer is due at `now`, by when it was last continued (`continuedAt`). PURE. */
function nextAction({ continuedAt = [] }: StallRecord, now: number): Decision["action"] {
  if (now - (continuedAt.at(-1) ?? -Infinity) < CONTINUE_SPACING_MS) return "none";
  return continuedAt.length < MAX_CONTINUES ? "nudge" : "replace";
}

/** When the stall `record` shows at `now` began, or null when it shows none. PURE. */
function stallBegan(record: StallRecord, now: number): number | null {
  const { errorAt, outputAt = now } = record;
  if (errorAt !== undefined && now - errorAt >= ERROR_CONFIRM_MS) return errorAt;
  return now - outputAt >= quietLimit(record) ? outputAt : null;
}

/** How long the reviewer of a record may say nothing: less while a continue is unanswered (`stalledAt` and `continuedAt` set, no `replacedAt`), and the full limit again for one heard from since. PURE. */
function quietLimit({ stalledAt, continuedAt, replacedAt }: StallRecord): number {
  const isContinueUnanswered = stalledAt !== undefined && continuedAt !== undefined && replacedAt === undefined;
  return isContinueUnanswered ? QUIET_AFTER_NUDGE_MS : QUIET_MS;
}

/** Whether the head of `record` is to be reported at `now`. PURE. */
export function isReported(record: StallRecord, now: number): boolean {
  return record.failed !== undefined || (record.stalledAt !== undefined && now - record.stalledAt >= ALERT_MS);
}
