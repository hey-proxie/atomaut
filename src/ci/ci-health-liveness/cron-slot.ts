/** The workflow's weekly slot in UTC, and the heading the run of a slot posts its comment under. */
import type { Slot } from "../ci-health-liveness.types.ts";

export const MS_PER_HOUR = 3_600_000;
export const MS_PER_DAY = 24 * MS_PER_HOUR;
export const DAYS_PER_WEEK = 7;

/**
 * @param date the instant whose UTC day is read
 * @returns the UTC day as `YYYY-MM-DD`
 */
const dayOf = (date: Date): string => date.toISOString().slice(0, "YYYY-MM-DD".length);

/**
 * `scripts/ci-health.mjs`'s `commentHeading`, restated here because that file is the project's and this is the tool's.
 * @param date the day the week is named by, as `YYYY-MM-DD`
 */
export const commentHeading = (date: string) => `## CI health, week of ${date}`;

const isNumericField = (field: string): boolean => /^\d{1,2}$/.test(field);

/**
 * The one cron of a workflow file, as a UTC slot. `null` when there is not exactly one numeric `m h * * d` cron, because a slot
 * this cannot name is not one to guess: the verdict for it is CANNOT TELL.
 * @param workflowText the workflow file's text
 */
export function slotFromWorkflow(workflowText: string): Slot | null {
  const crons = workflowText.matchAll(/^\s*-\s*cron:\s*["']([^"'\n]+)["']/gm).map((m) => m[1]).toArray();
  if (crons.length !== 1) return null;
  const fields = crons[0].trim().split(/\s+/);
  const [minute, hour, dayOfMonth, month, weekday] = fields;
  const isUnsupportedCron = fields.length !== 5 || dayOfMonth !== "*" || month !== "*" || ![minute, hour, weekday].every(isNumericField);
  if (isUnsupportedCron) return null;
  const slot = { minute: Number(minute), hour: Number(hour), weekday: Number(weekday) % DAYS_PER_WEEK };
  return slot.minute < 60 && slot.hour < 24 && Number(weekday) <= DAYS_PER_WEEK ? slot : null;
}

/**
 * The most recent slot at or before `now`.
 * @param now the instant the slot must be at or before
 * @param slot the cron slot in UTC
 * @param slot.minute the minute of the hour
 * @param slot.hour the hour of the day, in UTC
 * @param slot.weekday the day of the week, 0 for Sunday
 */
export function latestSlot(now: Date, { minute, hour, weekday }: Slot): Date {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour, minute));
  for (let back = 0; back <= DAYS_PER_WEEK; back += 1) {
    const candidate = new Date(today.getTime() - back * MS_PER_DAY);
    if (candidate.getUTCDay() === weekday && candidate <= now) return candidate;
  }
  throw new Error(`no ${weekday}-day slot found within a week of ${now.toISOString()}`);
}

/**
 * The week the comment is about: the seven whole UTC days before the run's day (`weeklyWindow`). The project's script names the week that ENDED: a run on UTC day D posts under the heading for D minus seven days.
 * The day used is the run's own UTC day, so a run delayed past midnight is still looked for under the heading it would have written, and a dispatch on another day cannot stand in for the scheduled run.
 * @param runCreatedAt the run's creation time, as GitHub gives it
 */
export function headingForRun(runCreatedAt: string) {
  const runDay = new Date(`${dayOf(new Date(runCreatedAt))}T00:00:00Z`);
  const weekBefore = new Date(runDay.getTime() - DAYS_PER_WEEK * MS_PER_DAY);
  return commentHeading(dayOf(weekBefore));
}
