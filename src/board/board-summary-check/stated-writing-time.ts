/**
 * The writing time a summary claims, read on London's wall clock.
 */

import { editionDay } from "../board-discussion.ts";
import type { InstantDriftInput, LondonWallClock, StatedWritingTime } from "./stated-writing-time.types.ts";

const MONTHS_IN_YEAR = 12;
const ANY_YEAR = 2000;
/**
 * The month names a summary writes ("on 13 September"), derived from the platform rather than retyped. Importing `board-document.ts`'s own `MONTHS` would pull that file's `gh` spawns into this one, and `board-document.ts` already imports this file.
 */
const MONTH_NAMES = Array.from({ length: MONTHS_IN_YEAR }, (_, month) =>
  new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: "UTC" }).format(Date.UTC(ANY_YEAR, month, 1)).toLowerCase());
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
const MINUTES_PER_DAY = HOURS_PER_DAY * MINUTES_PER_HOUR;
const MS_PER_MINUTE = 60_000;

/**
 * Pure: the writing time the summary CLAIMS, and how far it is from the moment given. It is exported so a test can drive it with fixtures, since the style test reads today's summary and returns early on most days.
 * The age is the minutes that passed: comparing `HH:MM` strings makes a summary written at 23:50 and read at 00:30 about 1,400 minutes old. A day named more than a day ahead of now is last year's, and a time stated later than now stays its distance ahead, never wrapped into yesterday.
 * The difference is in London wall-clock minutes, so across a clock change the age is one hour wrong either way.
 * @param text the summary's own text
 * @param now the render instant, or "HH:MM" in Europe/London
 * @returns null when no time is stated at all
 */
export function statedWritingTime(text: string, now: Date | string): StatedWritingTime | null {
  const match = /written at (\d{2}):(\d{2})(?: on (\d{1,2}) ([a-z]+))?/i.exec(text);
  if (!match) return null;
  const [, hh, mm, day, monthName] = match;
  const stated = `${hh}:${mm}`;
  const statedOfDay = Number(hh) * MINUTES_PER_HOUR + Number(mm);
  if (typeof now === "string") return driftFromClock(stated, statedOfDay, now);
  return driftFromInstant({ stated, statedOfDay, day, monthName, now });
}

function driftFromClock(stated: string, statedOfDay: number, now: string) {
  const [nowH, nowM] = now.split(":").map(Number);
  return { stated, driftMinutes: Math.abs((nowH * MINUTES_PER_HOUR + nowM) - statedOfDay) };
}

function driftFromInstant({ stated, statedOfDay, day, monthName, now }: InstantDriftInput) {
  const wall = londonWallMinutes(now);
  const month = monthName ? MONTH_NAMES.indexOf(monthName.toLowerCase()) : -1;
  if (month < 0) return { stated, driftMinutes: Math.abs((wall.minutes % MINUTES_PER_DAY) - statedOfDay) };
  const statedIn = (year: number) => Date.UTC(year, month, Number(day)) / MS_PER_MINUTE + statedOfDay;
  const statedAt = statedIn(wall.year - (statedIn(wall.year) - wall.minutes > MINUTES_PER_DAY ? 1 : 0));
  return { stated, driftMinutes: Math.abs(wall.minutes - statedAt) };
}

/**
 * An instant as LONDON wall-clock minutes since 1970-01-01 00:00 on that wall clock, with its London year. The
 * date is `editionDay`'s, the one definition of today; only the hour and minute are read here, from the same
 * instant, so there is one clock read however many fields come from it.
 * @param now the instant to convert
 */
function londonWallMinutes(now: Date): LondonWallClock {
  const day = editionDay(now);
  const [hour, minute] = new Intl.DateTimeFormat("en-GB",
    { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now).split(":").map(Number);
  const [year] = day.split("-").map(Number);
  return { year, minutes: Date.parse(`${day}T00:00:00Z`) / MS_PER_MINUTE + hour * MINUTES_PER_HOUR + minute };
}
