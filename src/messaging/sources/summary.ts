export const READY_LABEL = "ready";
export const IN_PROGRESS_LABEL = "in-progress";
export const NEEDS_CHAIRMAN_LABEL = "needs:chairman";
const DAY_MS = 86_400_000;
const MINUTES_PER_HOUR = 60;
/** Where `HH:MM` sits in an ISO timestamp (`2026-10-02T07:00:00.000Z`). */
const ISO_CLOCK = Object.freeze({ from: 11, to: 16 });
/** More than this is read as "cut off" and refused, rather than counted as if it were the whole. */
export const SUMMARY_LIST_LIMIT = 500;

type Reading = { ok: true; count: number } | { ok: false; reason: string };
export type SummaryCounts = { waiting: Reading; ready: Reading; merged: Reading; red: Reading; stalled: Reading };

export type SummaryReader = {
  issuesLabelled: (query: { repo: string; label: string; limit?: number }) => Promise<{ updatedAt?: string }[]>;
  mergedPullsSince: (query: { repo: string; sinceMs: number; limit?: number }) => Promise<unknown[]>;
  redPulls: (query: { repo: string; limit?: number }) => Promise<unknown[]>;
};

/**
 * THROWS nothing for a failed read: all failed is zero events, and the next tick tries again.
 * The source emits `summary:<local date>` on every tick from the configured time to midnight, and the ledger lets only the first through, so a timer that fires late, twice or after a restart cannot send two. A summary missed at the configured time is sent by the next tick, and its "as of" stamp says how late.
 * @param options the injected reader, the repository and the clock
 * @param options.github the reader of the counts
 * @param options.repo the repository, as owner/name
 * @param options.now the current time, in epoch milliseconds
 * @param options.summary the configured time and the zone it is read in
 * @param options.summary.at the configured time, HH:MM
 * @param options.summary.timezone the IANA zone the time is read in
 */
export async function observeSummary({ github, repo, now, summary }: { github: SummaryReader; repo: string; now: number; summary: { at: string; timezone: string; }; }): Promise<{ events: Record<string, unknown>[]; unread: string[]; }> {
  const { due, date } = summaryDue({ nowMs: now, at: summary.at, timeZone: summary.timezone });
  if (!due) return { events: [], unread: [] };
  const counts = await readSummaryCounts({ github, repo, nowMs: now });
  const readings = Object.entries(counts);
  const unread = readings.flatMap(([name, reading]) => (reading.ok ? [] : [`${name}: ${reading.reason}`]));
  if (unread.length === readings.length) return { events: [], unread };
  return { events: [summaryEvent({ date, now, counts })], unread };
}

function summaryEvent({ date, now, counts }: { date: string; now: number; counts: SummaryCounts; }): Record<string, unknown> {
  return {
    key: summaryKey(date), kind: "summary", severity: "info", firstSeenAt: now,
    text: formatSummary({ date, asOfMs: now, counts }), links: [], resolved: false,
  };
}

/**
 * Each line says what it counted, because "stalled" and "red" mean what a reader assumes unless told.
 * @param options the summary's date, its as-of time and its counts
 * @param options.date the local date, YYYY-MM-DD
 * @param options.asOfMs the time the counts were read, in epoch milliseconds
 * @param options.counts the reading of each count
 */
export function formatSummary({ date, asOfMs, counts }: { date: string; asOfMs: number; counts: SummaryCounts; }): string {
  return [
    `Daily summary ${date} (as of ${stamp(asOfMs)})`,
    `Waiting on you: ${show(counts.waiting)}`,
    `Ready rows: ${show(counts.ready)}`,
    `Merged in the last 24 h: ${show(counts.merged)}`,
    `Red (open pull requests with a failing check): ${show(counts.red)}`,
    `Stalled (in-progress rows untouched for 24 h): ${show(counts.stalled)}`,
  ].join("\n");
}

/**
 * A failed read prints `unread` and its reason, never 0, because "0 red" and "I could not look" are different states.
 * @param reading the reading of one count
 */
function show(reading: Reading): string {
  return reading.ok ? String(reading.count) : `unread (${reading.reason})`;
}

/**
 * HH:MMZ, the stamp the design's "as of" uses.
 * @param ms the instant, in epoch milliseconds
 */
function stamp(ms: number): string {
  return `${new Date(ms).toISOString().slice(ISO_CLOCK.from, ISO_CLOCK.to)}Z`;
}

/**
 * "Stalled" here is the cheapest honest reading: a claimed row nobody has touched for a day. The work gate's own two-hour claim nudge
 * is a finer instrument, and it is not repeated here.
 * @param options the reader, the repository and the time of the read
 * @param options.github the reader of the counts
 * @param options.repo the repository, as owner/name
 * @param options.nowMs the time of the read, in epoch milliseconds
 */
export async function readSummaryCounts({ github, repo, nowMs }: { github: SummaryReader; repo: string; nowMs: number; }): Promise<SummaryCounts> {
  const limit = SUMMARY_LIST_LIMIT;
  const sinceMs = nowMs - DAY_MS;
  const [waiting, ready, merged, red, stalled] = await Promise.all([
    count(() => github.issuesLabelled({ repo, label: NEEDS_CHAIRMAN_LABEL, limit })),
    count(() => github.issuesLabelled({ repo, label: READY_LABEL, limit })),
    count(() => github.mergedPullsSince({ repo, sinceMs, limit })),
    count(() => github.redPulls({ repo, limit })),
    count(() => github.issuesLabelled({ repo, label: IN_PROGRESS_LABEL, limit }), (row) => Date.parse(String(row.updatedAt)) < sinceMs),
  ]);
  return { waiting, ready, merged, red, stalled };
}

/**
 * `keep` says which of the rows count; the cut-off test is on the list as READ, before this.
 * The count is the LENGTH of what the reader returned, so a fixture returning three rows yields 3 and nothing here can type a number.
 * @param read the reader's call
 * @param keep says which of the rows count; all of them by default
 */
async function count<T>(read: () => Promise<T[]>, keep: (row: T) => boolean = () => true): Promise<Reading> {
  try {
    return countRows(await read(), keep);
  } catch (error) {
    return { ok: false, reason: reasonOf(error) };
  }
}

function countRows<T>(rows: T[], keep: (row: T) => boolean): Reading {
  if (!Array.isArray(rows)) return { ok: false, reason: "the reader did not return a list" };
  if (rows.length >= SUMMARY_LIST_LIMIT) return { ok: false, reason: `${rows.length} or more, the limit of the read` };
  return { ok: true, count: rows.filter(keep).length };
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * `date` is the LOCAL date, YYYY-MM-DD.
 * @param date the local date, YYYY-MM-DD
 */
export function summaryKey(date: string): string {
  return `summary:${date}`;
}

/**
 * `at` has been reached TODAY, in the zone's own clock. `>=` and not `===`: a tick that arrives at 08:03 is on time, and one that arrives
 * at 14:00 after the machine was off still owes the day's summary. A time the zone skips (01:30 on a spring-forward day) is reached
 * at the first minute after the gap.
 * @param options the time now, the configured time and the zone
 * @param options.nowMs the time now, in epoch milliseconds
 * @param options.at the configured time, HH:MM
 * @param options.timeZone the IANA zone the time is read in
 */
export function summaryDue({ nowMs, at, timeZone }: { nowMs: number; at: string; timeZone: string; }): { due: boolean; date: string; } {
  const clock = localClock(nowMs, timeZone);
  return { due: clock.minutes >= minutesOf(at), date: clock.date };
}

/**
 * Which instant the local clock reads. `hourCycle: "h23"` because `hour12: false` makes some runtimes print midnight as "24".
 * The local date and time come from `Intl`, never from a fixed offset: 08:00 in Europe/London is 08:00Z in winter and 07:00Z in summer, so an offset is wrong for half the year.
 * `ms` is epoch milliseconds and `timeZone` an IANA zone; returns the local calendar date as YYYY-MM-DD, and minutes since local midnight.
 * @param ms the instant, in epoch milliseconds
 * @param timeZone the IANA zone to read the clock in
 */
export function localClock(ms: number, timeZone: string): { date: string; minutes: number; } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(ms));
  const part = (type: string) => parts.find((candidate) => candidate.type === type)?.value ?? "";
  return { date: `${part("year")}-${part("month")}-${part("day")}`, minutes: Number(part("hour")) * MINUTES_PER_HOUR + Number(part("minute")) };
}

/**
 * Minutes since midnight, from `at` as "HH:MM".
 * @param at the time, as HH:MM
 */
function minutesOf(at: string): number {
  const [hour, minute] = at.split(":").map(Number);
  return hour * MINUTES_PER_HOUR + minute;
}
