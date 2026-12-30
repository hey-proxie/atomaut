/**
 * The two figures of a day that say whether files are still held for nothing (HEY-595). PURE: the overlaps `start_anyway` passed, and the minutes queued tickets waited for a file whose holder had nothing left to merge. The
 * second counts any idle holder with a merged pull request whose last read shows no unmerged change to the file, whatever it waits for, so it also shows the cases the release rule misses.
 */
import { hasMergedStepPull, isIdleOnNote, isReadForThisWait } from "../board-view/file-holds/file-release.ts";
import { overlapWait } from "../board-view/file-holds/overlap-hold.ts";
import type { OverlapWait } from "../board-view/file-holds/overlap-hold.types.ts";
import { repositoryPath } from "../board-view/file-holds/overlap-hold/counted-paths.ts";
import { doesPathsOverlap } from "../board-view/file-holds/overlap-hold/path-overlap.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { dayOf, type FileDay, type WaitDays } from "./record.ts";

const MINUTE_MS = 60_000;
/** The longest gap between two passes that still counts as one wait going on. */
const GAP_MINUTES = 2;

/**
 * `record` with the figures of the `queue` at `at` folded in: `record` itself when nothing changes. A day the record holds gets its figures from its first pass, at zero.
 * @param record the record so far
 * @param queue the queue as the pass left it
 * @param at the pass's time
 */
export function recordFileWaits(record: WaitDays, queue: Queue, at: number): WaitDays {
  return withOverrides(withToday(record, queue, at), queue);
}

/** `record` with today's minutes counted from `queue` at `at`. PURE. */
function withToday(record: WaitDays, queue: Queue, at: number): WaitDays {
  const today = dayOf(at);
  const current = fileDay(record, today);
  if (current === undefined) return record;
  const next = withMinutes(current, idleWaits(queue), Math.floor(at / MINUTE_MS));
  return next === current && record.days[today].files !== undefined ? record : withDay(record, today, next);
}

/** `record` with each overlap the queue's `entries` say was passed by hand named once, in the day it was. PURE. */
function withOverrides(record: WaitDays, { entries }: Queue): WaitDays {
  let next = record;
  for (const entry of entries) next = withOverride(next, entry);
  return next;
}

function withOverride(record: WaitDays, { ticket, overlapOverride }: Entry): WaitDays {
  if (overlapOverride === undefined) return record;
  const { holder, path, at } = overlapOverride;
  const date = dayOf(at);
  const id = `${ticket.key}>${at}`;
  const day = fileDay(record, date);
  if (day === undefined || day.overrides[id] !== undefined) return record;
  return withDay(record, date, { ...day, overrides: { ...day.overrides, [id]: { key: ticket.key, on: holder, path, at } } });
}

/** The file figures of `date` in `record`, none yet for a day it holds without them, or undefined for a day it does not hold. PURE. */
const fileDay = (record: WaitDays, date: string): FileDay | undefined =>
  record.days[date] === undefined ? undefined : record.days[date].files ?? { overrides: {}, free: {} };

const withDay = (record: WaitDays, date: string, files: FileDay): WaitDays => ({ ...record, days: { ...record.days, [date]: { ...record.days[date], files } } });

/** `day` with a minute more for each of `waiting` whose minute `now` it does not hold yet. PURE. */
function withMinutes(day: FileDay, waiting: readonly string[], now: number): FileDay {
  const due = waiting.filter((id) => (day.free[id]?.last ?? -1) < now);
  if (due.length === 0) return day;
  const counted = due.map((id) => [id, { minutes: minutesAt(day.free[id], now), last: now }] as const);
  return { ...day, free: { ...day.free, ...Object.fromEntries(counted) } };
}

/** The minutes of a wait counted `before`, at the minute `now`: a gap over {@link GAP_MINUTES} counts as one. PURE. */
function minutesAt(before: FileDay["free"][string] | undefined, now: number): number {
  if (before === undefined) return 1;
  const since = now - before.last;
  return before.minutes + (since <= GAP_MINUTES ? since : 1);
}

/** The keys, `<waiting>><holder>`, of the tickets of `queue` that wait this minute for a file with nothing left to merge. PURE. */
function idleWaits(queue: Queue): string[] {
  return queue.entries.filter((entry) => entry.phase === "queued").flatMap((entry) => idleWaitOf(entry, queue.entries));
}

function idleWaitOf(entry: Entry, entries: readonly Entry[]): string[] {
  const wait = overlapWait(entry, entries);
  const holder = entries.find(({ ticket }) => ticket.key === wait?.key);
  return wait !== null && holder !== undefined && hasNothingLeft(holder, wait, entry.plannedRepo) ? [`${entry.ticket.key}>${wait.key}`] : [];
}

/** Whether `holder` was read for the idle wait it is in and has no unmerged change to what `wait` names, in `repository` where the wait names none. PURE. */
function hasNothingLeft(holder: Entry, wait: OverlapWait, repository: string | undefined): boolean {
  const unmerged = holder.fileRelease?.unmerged;
  if (unmerged === undefined || !isDone(holder)) return false;
  const paths = wait.overlaps?.map(({ path }) => path) ?? [];
  return unmerged.every((file) => !isWaitedFor(file, paths, wait.repoWide ?? repository));
}

/** Whether `holder` has merged and was read idle in the wait it is in. PURE. */
const isDone = (holder: Entry): boolean => isIdleOnNote(holder) && hasMergedStepPull(holder) && isReadForThisWait(holder);

/** Whether the unmerged `file` is one of `paths`, or, with none named, in `repository`. PURE. */
function isWaitedFor(file: string, paths: readonly string[], repository: string | undefined): boolean {
  const [named, within] = repositoryPath(file);
  return paths.length === 0 ? named === repository : paths.some((path) => doesPathsOverlap(`${named}:${path}`, `${named}:${within}`));
}
