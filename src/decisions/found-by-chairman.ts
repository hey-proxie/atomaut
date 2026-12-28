// @ts-check
import type { FoundByChairmanReport, Row, Week, WeekPair } from "./found-by-chairman.types.ts";
import { verdictFor } from "./trend-verdict.ts";

/** `ceo` and `product-manager` apply the label by hand, so a row they do not label is not counted. */
export const LABEL = "found-by-chairman";
/** The count the org aims for: the chairman finding nothing the org had not found first. */
export const TARGET = 0;
/** The first UTC day rows were labelled (the backfill of #4124 starts here); a week that begins earlier was not being labelled. */
export const LABELLED_FROM = "2026-10-02T00:00:00Z";

const MS_PER_DAY = 86_400_000;
const DAYS_PER_WEEK = 7;
const DAY_LENGTH = "YYYY-MM-DD".length;
const COUNT_ID = "foundByChairman";

/** @param date @returns {string} `YYYY-MM-DDT00:00:00Z` */
const midnight = (date: Date): string => `${date.toISOString().slice(0, DAY_LENGTH)}T00:00:00Z`;

/**
 * @param week @returns {string} `2026-10-01 to 2026-10-07`: the last day INCLUDED, not the exclusive bound
 * @param week.since the since
 * @param week.until the until
 */
const spanOf = ({ since, until }: Week): string => `${since.slice(0, DAY_LENGTH)} to ${new Date(Date.parse(until) - MS_PER_DAY).toISOString().slice(0, DAY_LENGTH)}`;

/**
 * Only a read that succeeded may print 0, so a null count is printed as `unknown`.
 * @param report @returns {string} one line: the count, the target beside it, the rows, and the previous week with its direction word
 */
export function foundByChairmanLine(report: ReturnType<typeof foundByChairman>): string {
  const shown = report.count === null ? "unknown" : String(report.count);
  const rows = report.numbers.length === 0 ? "" : ` (${report.numbers.map((n) => `#${n}`).join(", ")})`;
  const was = report.verdict === "no baseline" ? "no baseline" : `${report.previousCount ?? "unknown"} (${report.verdict})`;
  return `week ${spanOf(report.week)}: ${shown} (target ${TARGET})${rows}; previous week ${spanOf(report.previousWeek)}: ${was}`;
}

/**
 * It counts the rows the chairman originated.
 * A zero from a week that begins before the first labelling is not a reading, so that week is no baseline.
 * @param rows every issue of the tracker, the listing `issues()` proved complete
 * @param now the moment the two weeks are counted back from
 */
export function foundByChairman(rows: Row[], now: Date): FoundByChairmanReport {
  const { current, previous } = weeksBefore(now);
  const numbers = opened(rows, current);
  const previousNumbers = opened(rows, previous);
  const count = numbers === null ? null : numbers.length;
  const previousCount = previousNumbers === null || previous.since < LABELLED_FROM ? null : previousNumbers.length;
  const prior = { status: previous.since < LABELLED_FROM ? "none" : "read", numbers: { [COUNT_ID]: previousCount } };
  const verdict = verdictFor({ better: "lower", previous: previousNumbers === null ? { status: "unreadable" } : prior, id: COUNT_ID, current: count });
  return { week: current, previousWeek: previous, count, numbers: numbers ?? [], previousCount, verdict };
}

/**
 * The seven whole UTC days before `now`'s day (`scripts/ci-health.mjs`'s `weeklyWindow`, so a Monday run reads Monday to Sunday), and the seven before those.
 * @param now @returns {{ current: Week, previous: Week }}
 */
export function weeksBefore(now: Date): WeekPair {
  const today = Date.parse(midnight(now));
  const at = (weeksBack: number) => midnight(new Date(today - weeksBack * DAYS_PER_WEEK * MS_PER_DAY));
  return { current: { since: at(1), until: at(0) }, previous: { since: at(2), until: at(1) } };
}

/**
 * The numbers of the labelled rows opened in `week`, or `null` when a labelled row's opening cannot be read (that row might belong to the week).
 * A row counts in the week it was opened, not the week it was labelled, because the label is applied after the fact.
 * @param rows @param {Week} week @returns {number[] | null}
 */
function opened(rows: Row[], week: Week): number[] | null {
  const labelled = rows.filter((r) => r.labelNames.includes(LABEL));
  const times = labelled.map((r) => Date.parse(r.createdAt ?? ""));
  if (times.some(Number.isNaN)) return null;
  return labelled.filter((_, i) => times[i] >= Date.parse(week.since) && times[i] < Date.parse(week.until)).map((r) => r.number).toSorted((a, b) => a - b);
}
