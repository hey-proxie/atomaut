/**
 * Split out of `src/board-schedule-liveness.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: DAY_MS, STALE_AFTER_DAYS, missedDays. The reasoning each declaration carries moved with it.
 */
// @ts-check

/**
 * How many days without an edition before this is a finding rather than a gap.
 *
 * THREE, and the number is argued rather than picked. One is normal: the gate refuses an edition when no
 * summary was written, which is the pipeline working. Two spans a weekend. Three consecutive days with no
 * edition is longer than any refusal this pipeline is designed to produce, so it is the first count at
 * which "the schedule is dead" beats "a summary was skipped" as an explanation — and it still has to say
 * which, because the count alone cannot.
 */
export const STALE_AFTER_DAYS = 3;

export const DAY_MS = 86_400_000;

/**
 * The days between the last edition and today, and whether each one had a summary written for it.
 *
 * This is what separates the two causes. A day with a summary and no edition accuses the SCHEDULE; a day
 * with neither accuses nobody — the gate refused exactly as designed.
 *
 * @returns
 */
export function missedDays({ lastDay, now, hasSummary }: { lastDay: string | null; now: Date; hasSummary: (day: string) => boolean; }): { day: string; summary: boolean; }[] {
  const out = [];
  const start = lastDay ? Date.parse(`${lastDay}T00:00:00Z`) + DAY_MS : now.getTime() - STALE_AFTER_DAYS * DAY_MS;
  for (let timestamp = start; timestamp < now.getTime(); timestamp += DAY_MS) {
    const day = new Date(timestamp).toISOString().slice(0, 10);
    out.push({ day, summary: hasSummary(day) });
  }
  return out;
}
