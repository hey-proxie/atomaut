// @ts-check
/**
 * module: the board's one comment on a held pull request (HEY-679): posted when the hold starts, edited in place when what it waits for changes, and edited to say the hold ended. It starts with a marker, so it asks nobody for a round.
 */
import { attemptAsync } from "../../lib/attempt.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { BOARD_HOLD_NOTICE } from "../pull-reading/board-notices.ts";
import type { HeldPull, HeldRecord, NoticeDue, NoticeWrite, Waits } from "./index.types.ts";
import { ROUND_OWED_MS } from "./review-look.ts";
import { readHeld, writeHeld } from "./store.ts";
import { clockOf } from "./waits-for.ts";

/** How long a comment that could not be posted is left before it is tried again, unless what it says changes. */
export const NOTICE_RETRY_MS = 10 * 60_000;

/**
 * The comment for a hold that started `since` and waits for what `waits` says. It names clock times and no count of minutes, so it stays true without edits. PURE.
 * @param since when the hold started, in ms
 * @param waits what the pull request waits for, and what a person is to do
 */
export function noticeOf(since: number, waits: Waits): string {
  const { line, action } = waits;
  const sentence = line.startsWith("waits ") ? `It ${line}` : `${line.charAt(0).toUpperCase()}${line.slice(1)}`;
  return `${BOARD_HOLD_NOTICE}\nHeld by the board since ${clockOf(since)}. ${sentence}. ${action}`;
}

/** The comment for a hold that ended `at`. PURE. */
export const endedNoticeOf = (at: number): string => `${BOARD_HOLD_NOTICE}\nThe board's hold ended at ${clockOf(at)}.`;

/** Write each comment of `context`'s record that is due, one after another. A refusal is said on the log, and tried again at the next change or after {@link NOTICE_RETRY_MS}. */
export async function postNotices(context: PoolContext): Promise<void> {
  const canEdit = context.codeHost.setPullNotice !== undefined;
  if (!canEdit && context.codeHost.commentOnPull === undefined) return;
  const urls = Object.keys(readHeld(context.settings.stateDir));
  for (const url of urls) {
    const each = readHeld(context.settings.stateDir)[url];
    if (each !== undefined && isNoticeDue(each, { now: context.now(), canEdit })) await post(context, url, each);
  }
}

/**
 * Whether the comment of `held` is to be written `at` a pass. A host that can edit gets every change; any other gets one comment when the hold starts and one when it ends. PURE.
 * @param held the held pull request as the record has it
 * @param at the time of the pass, and whether the host can edit
 */
export function isNoticeDue(held: HeldPull, at: NoticeDue): boolean {
  if (held.posted === held.notice || isLeftForNow(held, at.now) || isStillSettling(held, at.now)) return false;
  return at.canEdit || held.posted === undefined || held.endedAt !== undefined;
}

/** Whether what is waited for has been unsettled since `unsettledAt` for less than a minute by `now`, in a hold not ended (`endedAt`): the next look settles it, so it is not written yet. PURE. */
const isStillSettling = ({ unsettledAt, endedAt }: HeldPull, now: number): boolean => endedAt === undefined && unsettledAt !== undefined && now - unsettledAt < ROUND_OWED_MS;

/** Whether this very comment (`notice`) was refused (`failed`) too short a while before `now` to be tried again. PURE. */
const isLeftForNow = ({ notice, failed }: HeldPull, now: number): boolean => failed?.notice === notice && now - failed.at < NOTICE_RETRY_MS;

async function post(context: PoolContext, url: string, held: HeldPull): Promise<void> {
  const { notice } = held;
  const asked = await attemptAsync(() => written(context, url, notice));
  if (!asked.ok) log(`${url}: the comment that says why it is held could not be posted: ${messageOf(asked.error).split("\n", 1)[0]}`);
  const record = readHeld(context.settings.stateDir);
  const at = context.now();
  writeHeld(context.settings.stateDir, withPosted(record, url, { held, at, failedAt: asked.ok ? undefined : at }));
}

async function written({ codeHost }: PoolContext, url: string, notice: string): Promise<void> {
  if (codeHost.setPullNotice === undefined) await codeHost.commentOnPull?.(url, notice);
  else await codeHost.setPullNotice(url, { marker: BOARD_HOLD_NOTICE, body: notice });
}

/**
 * `record` with what came of writing the comment of `url`: an ended hold whose end is said is dropped, and one whose record went while its comment was being written is put back as ended, so the comment is not left saying it holds. PURE.
 * @param record the record as it is now
 * @param url the pull request
 * @param write the comment written, and when it failed
 */
function withPosted(record: HeldRecord, url: string, write: NoticeWrite): HeldRecord {
  const { held, at, failedAt } = write;
  const { notice } = held;
  const kept = record[url];
  if (kept === undefined) return failedAt === undefined && held.endedAt === undefined ? { ...record, [url]: { ...held, posted: notice, endedAt: at, notice: endedNoticeOf(at) } } : record;
  if (failedAt !== undefined) return { ...record, [url]: { ...kept, failed: { notice, at: failedAt } } };
  const isEndSaid = kept.endedAt !== undefined && kept.notice === notice;
  return isEndSaid ? withoutKeys(record, url) : { ...record, [url]: { ...withoutKeys(kept, "failed"), posted: notice } };
}
