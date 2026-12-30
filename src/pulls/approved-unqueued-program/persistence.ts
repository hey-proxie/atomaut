/**
 * Whether the count has stood above 0 for days: the streak the row's comments show, and the incident it files.
 */

import { recordFailures } from "../../failures/failure-ledger.ts";
import type { FailureEvent } from "../../failures/failure-ledger.types.ts";
import { editComment } from "../../ticket-port/approved-unqueued-reads.ts";
import type { CountsOfRowInput, EndBudgetRefusedDayInput, IncidentInput, RecordIncidentsInput } from "../approved-unqueued.types.ts";
import { MINUTE_MS } from "./approval-to-queue.ts";
import { isBudgetRefusedIn, parseKey,READING_ROW } from "./day-comment.ts";

const DAY_MS = 24 * 60 * MINUTE_MS;

/** A streak of this many consecutive days with a count above 0 is the incident. */
export const PERSIST_DAYS = 2;

/** The failure-ledger class key, an event kind like `row-not-finishable`; NOT in `FAILURE_KINDS`, for the reason `CHAIRMAN_LABEL_NOT_CHAIRMAN_KIND` (`failure-ledger.ts`) states. */
export const APPROVED_UNQUEUED_KIND = "approved-unqueued";

const DAY_LENGTH = 10;

export const utcDay = (at: number): string => new Date(at).toISOString().slice(0, DAY_LENGTH);

export const dayBefore = (day: string, days: number): string => utcDay(Date.parse(`${day}T00:00:00Z`) - days * DAY_MS);

export function recordIncidents({ logPath, day, counts, repo, now }: RecordIncidentsInput): number {
  const events = incidentEvents({ day, counts, repo });
  return recordFailures({ logPath, events, now }).appended;
}

/**
 * PURE. THE INCIDENT: exactly when the run ending today REACHES {@link PERSIST_DAYS}, so one standing wait is one incident and not one a day. The ref cites each day's reading as
 * `<repo>#<row>@<day>=<count>`, and `recordFailures` skips a (class, ref) it holds, so a re-run of the same day appends nothing twice.
 * @param input the day, the counts and the repository
 * @param input.day the day the run ends on
 * @param input.counts the day-to-count map the row holds
 * @param input.repo the home repository
 */
export function incidentEvents({ day, counts, repo }: IncidentInput): FailureEvent[] {
  if (streakEnding(day, counts) !== PERSIST_DAYS) return [];
  const cited = Array.from({ length: PERSIST_DAYS }, (_unused, at) => dayBefore(day, PERSIST_DAYS - 1 - at))
    .map((each) => `${repo}#${READING_ROW}@${each}=${counts.get(each)}`);
  return [{ classKey: APPROVED_UNQUEUED_KIND, ref: cited.join(",") }];
}

/**
 * PURE. How many CONSECUTIVE days, ending at `day`, have a count above 0, from the counts the row holds (`day -> count`, `null` for `unread`). A missing day or an `unread` one
 * ends the run, because a day that cannot be cited is not a reading and neither is it a 0.
 * @param day the last day of the run, as YYYY-MM-DD
 * @param counts the day-to-count map the row holds, `null` for unread
 */
export function streakEnding(day: string, counts: ReadonlyMap<string, number | null>): number {
  let streak = 0;
  for (let at = day; ; at = dayBefore(at, 1)) {
    if (!isStreakDay(counts.get(at) ?? 0)) return streak;
    streak += 1;
  }
}

function isStreakDay(count: number): boolean {
  return count !== 0;
}

export function countsOfRow({ keyed, day, repo, run }: CountsOfRowInput): Map<string, number | null> {
  const counts = new Map<string, number | null>();
  for (const { body } of keyed) { const key = parseKey(body); if (key !== null) counts.set(key.day, key.count); }
  endBudgetRefusedDay({ keyed, yesterday: dayBefore(day, 1), repo, run, counts });
  return counts;
}

/**
 * The previous day's comment, when it still carries a budget refusal and a count (#1674): its key is stamped `unread` in the row, so it ends the streak, and its count is forgotten.
 * @param day what the stamping reads and edits
 * @param day.keyed the row's keyed comments, as read
 * @param day.yesterday the day before the reading's day
 * @param day.repo the home repository
 * @param day.run the seam that runs one gh command
 * @param day.counts the day-to-count map, stamped `unread` for `yesterday` here
 */
function endBudgetRefusedDay({ keyed, yesterday, repo, run, counts }: EndBudgetRefusedDayInput): void {
  const ended = keyed.find(({ body }) => parseKey(body)?.day === yesterday);
  if (ended === undefined || !isBudgetRefusedIn(ended.body) || parseKey(ended.body)?.count === null) return;
  editComment({ repo, id: ended.id, body: ended.body.replace(/^(<!-- approved-unqueued: \S+) count=\d+ -->/, "$1 count=unread -->"), run });
  counts.set(yesterday, null);
}
