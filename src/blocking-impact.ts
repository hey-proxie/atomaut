// @ts-check
import { minutesSince } from "./blocking-impact/gate-orders.ts";
import type { DeadlockSummary, TopBlocker, BlockingRecord } from "./index.types.ts";

export const BLOCKING_MIN_ROWS = 5;
/** The failure-ledger class key (`FAILURE_KINDS` is the closed list of the first move; this is the third fix's own key, read by `class-repeat` as any ledger key is). */
export const LOCK_GRIDLOCK_KIND = "lock-gridlock";
/** The ledger class key of a cycle the gate escalated (agent-org#5009): a pull request waiting on a row B4 shelves because of that pull request. Not seeded in `FAILURE_KINDS`, for `LOCK_GRIDLOCK_KIND`'s reason. */
export const B4_DEADLOCK_KIND = "b4-deadlock";
/** How long a fired episode may stand before the escalation goes: the 30 that fired it plus 30 for the holder to act on the wake (agent-org#1426). */
export const BLOCKING_ESCALATE_MINUTES = 60;
/** The record's file name in the state directory. */
export const BLOCKING_FILE = "blocking-impact.json";
/** The tick runs every two minutes; a gap beyond this is a break in observation, not a long shelving. */
export const MAX_TICK_GAP_MS = 10 * 60 * 1000;
const MS_PER_MINUTE = 60 * 1000;
const DAY_MS = 24 * 60 * MS_PER_MINUTE;

/**
 * THE DAILY PASS'S LINE: the holder with the most ROW-MINUTES (rows shelved times minutes shelved) in the 24 hours to `now`, with the row it holds, the most rows it shelved at a
 * tick and the minutes it shelved anything. `null` when nothing was shelved behind anyone in the window (which is a reading, and the caller says so).
 * @param record the blocking record, with its samples
 * @param now the time the daily pass runs at, in ms
 */
export function topBlocker(record: BlockingRecord, now: number): TopBlocker | null {
  const byHolder = new Map<string, TopBlocker>();
  const inWindow = record.samples.filter((s) => s.at > now - DAY_MS && s.at <= now).toSorted((a, b) => a.at - b.at);
  for (const sample of inWindow) {
    const prior = byHolder.get(sample.holder);
    byHolder.set(sample.holder, {
      holder: sample.holder, row: sample.row ?? prior?.row ?? null, rows: Math.max(prior?.rows ?? 0, sample.rows), minutes: (prior?.minutes ?? 0) + sample.minutes, rowMinutes: (prior?.rowMinutes ?? 0) + sample.rows * sample.minutes,
    });
  }
  const ranked = byHolder.values().toArray().toSorted((a, b) => b.rowMinutes - a.rowMinutes || a.holder.localeCompare(b.holder));
  return ranked[0] ?? null;
}

/**
 * THE DAILY PASS'S COUNT (agent-org#5009): cycles broken in the 24 hours to `now` with how long each stood, and the ones still standing. A record with neither is `found: 0`, which is a reading.
 * @param record the blocking record
 * @param now the time the pass runs at, in ms
 */
export function deadlockSummary(record: BlockingRecord, now: number): DeadlockSummary {
  const standing = Object.entries(record.deadlocks ?? {}).map(([key, episode]) => ({ key, minutes: minutesSince(episode.since, now) }));
  const broken = (record.brokenDeadlocks ?? []).filter((b) => b.at > now - DAY_MS && b.at <= now).map(({ key, minutes, escalated }) => ({ key, minutes, escalated }));
  return { found: standing.length + broken.length, standing, broken };
}

/**
 * @param text the record file's text
 * @returns the record; throws for text that is not one (the caller tells an absent file, ENOENT, from a corrupt one)
 */
export function parseRecord(text: string): BlockingRecord {
  const parsed = JSON.parse(text);
  const isMalformed = typeof parsed?.at !== "number" || typeof parsed.episodes !== "object" || parsed.episodes === null || !Array.isArray(parsed.samples);
  if (isMalformed) {
    throw new Error(`${BLOCKING_FILE} is not a blocking record: ${text.slice(0, 120)}`);
  }
  return parsed as BlockingRecord;
}
