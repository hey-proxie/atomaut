/**
 * The measures a repository's reading is made of: deployment frequency, lead time, change failure and time to restore, from its releases, merges and regression rows.
 */
import { LOOKBACK_DAYS, MIN_RELEASES_FOR_A_RATE, FAILURE_FOLLOW_HOURS, MS_PER_MINUTE, MS_PER_HOUR, MS_PER_DAY, PERCENT } from "./reading-rules.ts";
import type { Release, MergedPr, Regression } from "./reading-shapes.ts";
import { firstContaining } from "./ancestry-history.ts";
import type { Context } from "./ancestry-history.ts";
import { median } from "./median-of.ts";

/** @param ms @returns {string} the UTC date, `YYYY-MM-DD` */
export const utcDate = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/**
 * The fixes of the regression rows, the rows that carry none contributing nothing; `null` rows (regressions that could not be read) contribute none.
 * @param rows the regression rows in scope, or `null` when they could not be read
 */
export function fixesOf(rows: { regression: Regression; fix: (Release & { at: number; }) | null; }[] | null) {
  return rows === null ? [] : rows.flatMap((row) => (row.fix === null ? [] : [row.fix]));
}

/**
 * The OLDEST commit the metrics will ask a release about: the base every range is taken from (see `ancestryOf`). `null` when nothing will be asked.
 * @param input @returns {string | null}
 * @param input.releasable the list of MergedPr
 * @param input.regressions the list of Regression
 */
export function oldestCommit({ releasable, regressions }: { releasable: MergedPr[]; regressions: Regression[]; }): string | null {
  const asked: { commit: string; at: number; }[] = [];
  for (const pr of releasable) if (pr.mergeCommit !== null) asked.push({ commit: pr.mergeCommit, at: Date.parse(pr.mergedAt) });
  for (const regression of regressions) if (regression.fixCommit !== null) asked.push({ commit: regression.fixCommit, at: Date.parse(regression.fixMergedAt ?? regression.openedAt) });
  const dated = asked.filter((entry) => !Number.isNaN(entry.at)).sort((a, b) => a.at - b.at);
  return dated.length === 0 ? null : dated[0].commit;
}

/**
 * A regression row belongs to the window if it is still open, or was closed (by the pull request that fixed it, or by hand) inside it: one fixed before the
 * window is a restoration the window did not see, and no release in the window can be marked as followed by it.
 * @param regression the regression row
 * @param windowStart the start of the window, in ms
 * @returns whether the row belongs to the window
 */
export function regressionInScope(regression: Regression, windowStart: number): boolean {
  if (regression.closedAt === null) return true;
  return Date.parse(regression.fixMergedAt ?? regression.closedAt) >= windowStart;
}

/**
 * Time to restore: regression opened -> the release that closes it. A row not yet closed by a release is counted at its CURRENT age and marked unrestored.
 * A row closed with no pull request behind it has no release to measure to: it is named, not guessed.
 * @param options the rows and the window
 * @param options.rows the regression rows, each with the release that closes it
 * @param options.windowStart the start of the window, in ms
 * @param options.now the time the reading is taken, in ms
 */
export function timeToRestore({ rows, windowStart, now }: { rows: { regression: Regression; fix: (Release & { at: number; }) | null; }[]; windowStart: number; now: number; }) {
  const { minutes, unrestored, unattributed } = restoreTally({ rows, windowStart, now });
  return { value: median(minutes), maxMinutes: minutes.length === 0 ? null : Math.max(...minutes), rows: minutes.length, unrestored, unattributed,
    undefinedBecause: minutes.length === 0 ? `no regression row restored or still open in the last ${LOOKBACK_DAYS} days` : null };
}

/**
 * The minutes of each regression row that was restored or is still open, and how many were open or unattributed.
 * @param options the rows and the window
 * @param options.rows the regression rows, each with the release that closes it
 * @param options.windowStart the start of the window, in ms
 * @param options.now the time the reading is taken, in ms
 */
function restoreTally({ rows, windowStart, now }: { rows: { regression: Regression; fix: (Release & { at: number; }) | null; }[]; windowStart: number; now: number; }): { minutes: number[]; unrestored: number; unattributed: number; } {
  const minutes: number[] = [];
  let unrestored = 0;
  let unattributed = 0;
  for (const { regression, fix } of rows) {
    const opened = Date.parse(regression.openedAt);
    if (fix !== null && fix.at >= windowStart) minutes.push((fix.at - opened) / MS_PER_MINUTE);
    else if (fix === null && regression.fixCommit === null && regression.closedAt !== null) unattributed += 1;
    else if (fix === null) { unrestored += 1; minutes.push((now - opened) / MS_PER_MINUTE); }
  }
  return { minutes, unrestored, unattributed };
}

/**
 * Change failure rate over the window's releases: deprecated, or followed within `FAILURE_FOLLOW_HOURS` by a release that closes a regression row.
 * @param options the releases in the window and the fixes
 * @param options.inWindow the releases in the window
 * @param options.fixes the releases that closed a regression row
 */
export function changeFailure({ inWindow, fixes }: { inWindow: (Release & { at: number; })[]; fixes: (Release & { at: number; })[]; }) {
  const followed = (release: Release & { at: number; }) => fixes.some((fix) => fix.at > release.at && fix.at - release.at <= FAILURE_FOLLOW_HOURS * MS_PER_HOUR);
  const failed = inWindow.filter((release) => release.deprecated || followed(release));
  const rate = inWindow.length === 0 ? null : Math.round((PERCENT * failed.length) / inWindow.length);
  return { value: rate, releases: inWindow.length, failed: failed.length, fewReleases: inWindow.length < MIN_RELEASES_FOR_A_RATE,
    undefinedBecause: rate === null ? `no release in the last ${LOOKBACK_DAYS} days` : null };
}

/**
 * Lead time: merge -> the first release containing the merge commit; an unreleased merge at its current age. Median and maximum over all of them.
 * An unreleased merge is counted at its current age and marked unreleased, so a 14-day wait is a number.
 * @param options the releasable merges, the ancestry context and the time
 * @param options.releasable the releasable merged pull requests
 * @param options.context what every ancestry question shares
 * @param options.now the time the reading is taken, in ms
 * @returns `block` null with a reason when any ancestry could not be read
 */
export function leadTime({ releasable, context, now }: { releasable: MergedPr[]; context: Context; now: number; }): { block: object | null; reason: string | null; } {
  const times: LeadTimes = { minutes: [], unreleased: [] };
  for (const pr of releasable) {
    if (!addLeadTime(times, { pr, context, now })) return { block: null, reason: `ancestry of #${pr.number} could not be read` };
  }
  return { block: leadTimeBlock(times), reason: null };
}

/** The minutes each released merge waited, and each unreleased merge at its current age. */
type LeadTimes = { minutes: number[]; unreleased: { number: number; minutes: number; }[]; };

function addLeadTime(times: LeadTimes, { pr, context, now }: { pr: MergedPr; context: Context; now: number; }): boolean {
  const mergedAt = Date.parse(pr.mergedAt);
  const { release, unreadable } = firstContaining({ ...context, commit: pr.mergeCommit, notBefore: mergedAt });
  if (unreadable) return false;
  if (release === null) times.unreleased.push({ number: pr.number, minutes: (now - mergedAt) / MS_PER_MINUTE });
  else times.minutes.push((release.at - mergedAt) / MS_PER_MINUTE);
  return true;
}

function leadTimeBlock({ minutes, unreleased }: LeadTimes): object {
  const all = [...minutes, ...unreleased.map((u) => u.minutes)];
  const oldest = unreleased.length === 0 ? null : Math.max(...unreleased.map((u) => u.minutes));
  return { medianMinutes: median(all), maxMinutes: all.length === 0 ? null : Math.max(...all), changes: all.length, unreleased: unreleased.length, oldestUnreleasedMinutes: oldest,
    undefinedBecause: all.length === 0 ? `no releasable change merged in the last ${LOOKBACK_DAYS} days` : null };
}

/**
 * Deployment frequency: releases in the window, per UTC day, and the days a releasable change merged and nothing shipped (today excluded: it is not over).
 * The target is one release on any day a releasable change merged.
 * @param options the releases, the releasable merges and the time
 * @param options.releases the releases
 * @param options.releasable the releasable merged pull requests, `null` when they could not be read
 * @param options.now the time the reading is taken, in ms
 */
export function deploymentFrequency({ releases, releasable, now }: { releases: (Release & { at: number; })[]; releasable: MergedPr[] | null; now: number; }) {
  const dates = windowDates(now);
  const inWindow = releases.filter((release) => dates.includes(utcDate(release.at)) && release.at <= now);
  const perDay = Object.fromEntries(dates.map((date) => [date, inWindow.filter((release) => utcDate(release.at) === date).length]));
  const mergedDays = releasable === null ? null : new Set(releasable.map((pr) => utcDate(Date.parse(pr.mergedAt))));
  const missedDays = mergedDays === null ? null : dates.filter((date) => date !== utcDate(now) && mergedDays.has(date) && perDay[date] === 0);
  return { value: inWindow.length, releases: inWindow, perDay, missedDays, undefinedBecause: null };
}

/** @param now @returns {string[]} the `LOOKBACK_DAYS` UTC dates ending with today's, oldest first */
function windowDates(now: number): string[] {
  return Array.from({ length: LOOKBACK_DAYS }, (_, back) => utcDate(now - (LOOKBACK_DAYS - 1 - back) * MS_PER_DAY));
}
