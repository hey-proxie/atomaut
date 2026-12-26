// @ts-check
/**
 * The doctor's "event loop" and "page reads" rows (HEY-28), from the minutes the instance wrote in its state (`ticket-mode/instance-health/loop-minutes.ts`). PURE over the file's text and the clock.
 *
 * THE "PAGE READS" ROW JUDGES THE BOARD'S OWN TIME (HEY-402), not how long a read took: a read that waits on Linear leaves the request thread free. That wait is said apart and never fails the row. A minute written
 * before the two were split is judged by the whole durations.
 *
 * AN HOUR WITH NOTHING TO JUDGE PRINTS NEITHER ROW. The board's `doctor` window reads a missing row as a source it could not read, so an hour with no run live is never a pass. A "live-run hour" row says why the others
 * are missing; its name holds neither of theirs, since the window finds a row by its name.
 *
 * A FAILING ROW SAYS WHEN ITS LATEST SLOW MINUTE ENDED (`at`). The row looks back an hour, so a window that has just begun would otherwise fail on minutes from before it.
 */
import { clock, counted, nearestRank } from "../../lib/text/reading-words.ts";
import { parseMinutes, routeOf } from "../../ticket-mode/instance-health/loop-minutes.ts";
import type { Check } from "./rows/check-row.types.ts";
import type { JudgedRow, Route } from "./doctor-loop.types.ts";
import type { LoopMinute } from "../../ticket-mode/instance-health/loop-minute.types.ts";
import type { ReadDurations } from "../../ticket-mode/instance-health/loop-minute.types.ts";

const HOUR_MS = 60 * 60_000;
/** A minute with a run live whose request-thread p99 is this or more fails the "event loop" row. */
const LOOP_LIMIT_MS = 100;
/** A route whose p99 of the board's own time over the hour is this or more fails the "page reads" row. */
const READ_LIMIT_MS = 200;
/** A route whose p99 wait on Linear over the hour is this or more is said to have been slow. Linear's usual answers take 0.2 to 1.1 s. */
const SLOW_LINEAR_MS = 1000;
/** How many routes after the slowest the "page reads" row names. */
const OTHER_ROUTES = 3;

/** The two rows over the hour before `now`, or why they are not there. `text` is the file at `path`, null when it cannot be read. PURE. */
export function loopRows(text: string | null, now: number, path: string): Check[] {
  if (text === null) return [unmeasured(`no minute record at ${path} yet`)];
  const hour = parseMinutes(text).filter((minute) => minute.at > now - HOUR_MS && minute.at <= now);
  const live = hour.filter((minute) => minute.live > 0);
  if (live.length === 0) return [unmeasured("no run was live in the last hour, so the event loop and page reads are not measured")];
  return [eventLoopRow(live), pageReadsRow(hour)];
}

/** The row that says `why` a row is missing. PURE. */
const unmeasured = (why: string): Check => ({ name: "live-run hour", ok: true, warning: true, detail: why, fix: "nothing to do: the rows are read again once a run has been live and the pages have been read" });

/** The worst p99 of the minutes with a run live (`live` holds at least one), and the minute it was. PURE. */
function eventLoopRow(live: readonly LoopMinute[]): Check {
  let worst = live[0];
  for (const minute of live) if (minute.p99Ms > worst.p99Ms) worst = minute;
  return judged("event loop", {
    failedAt: latest(live.filter((minute) => minute.p99Ms >= LOOP_LIMIT_MS)),
    detail: `worst request-thread p99 ${worst.p99Ms} ms at ${clock(worst.at)}, over ${counted(live.length, "minute")} with a run live in the last hour`,
    fix: "`GET /api/health` names the calls that held the loop (`blocking`): file a ticket naming the call sites",
  });
}

/** The row of `name` that says `detail`: `ok` when nothing failed it, else with its `fix` and, as its `at`, when the latest thing that did was (`failedAt`). PURE. */
const judged = (name: string, { failedAt, detail, fix }: JudgedRow): Check =>
  (failedAt === undefined ? { name, ok: true, detail, fix: null } : { name, ok: false, detail, fix, at: failedAt });

/** When the last of `minutes` ended, or undefined for none. PURE. */
const latest = (minutes: readonly LoopMinute[]): number | undefined => (minutes.length === 0 ? undefined : Math.max(...minutes.map((minute) => minute.at)));

/** Each route's p99 of the board's own time over every read of `minutes`, the slowest first, then its wait on Linear. PURE. */
function pageReadsRow(minutes: readonly LoopMinute[]): Check {
  const routes = routesOf(minutes.map(ownOf));
  if (routes.length === 0) return unmeasured("no page read in the last hour, so page reads are not measured");
  const slow = routes.filter((route) => route.p99Ms >= READ_LIMIT_MS);
  return judged("page reads", {
    failedAt: latest(minutes.filter((minute) => hasSlowRead(minute, slow))),
    detail: `${slowestWords(routes)}, ${counted(routes.reduce((sum, { count }) => sum + count, 0), "read")} in the last hour${waitWords(minutes)}`,
    fix: "the request thread answers this route too slowly: file a ticket naming it",
  });
}

/** The board's own time of each read of `minute`, or each whole duration where it was written before the two were split. PURE. */
const ownOf = (minute: LoopMinute): ReadDurations => minute.own ?? minute.reads;

/** Whether `minute` holds a read of one of `routes` the board itself spent the limit or more on. PURE. */
const hasSlowRead = (minute: LoopMinute, routes: readonly Route[]): boolean =>
  Object.entries(ownOf(minute)).some(([name, durations]) => routes.some(({ route }) => route === routeOf(name)) && durations.some((ms) => ms >= READ_LIMIT_MS));

/** The route that waited longest on Linear in `minutes`, by the p99 of its reads that waited, or nothing when no read did. PURE. */
function waitWords(minutes: readonly LoopMinute[]): string {
  const [longest] = routesOf(minutes.map((minute) => minute.trackerWaits ?? {}));
  if (longest === undefined) return "";
  const { route, p99Ms } = longest;
  return p99Ms >= SLOW_LINEAR_MS ? `; Linear was slow: ${route} waited p99 ${p99Ms} ms` : `; waited on Linear apart from that: ${route} p99 ${p99Ms} ms`;
}

/** The routes of `reads`, one entry for each minute, the slowest p99 first. PURE. */
function routesOf(reads: readonly ReadDurations[]): Route[] {
  return [...durationsByRoute(reads)].map(([route, durations]) => ({ route, count: durations.length, p99Ms: nearestRank(durations, 0.99) })).toSorted((a, b) => b.p99Ms - a.p99Ms);
}

/** Every duration of `reads`, by route. PURE. */
function durationsByRoute(reads: readonly ReadDurations[]): Map<string, number[]> {
  const routes = new Map<string, number[]>();
  const readings = reads.flatMap((each) => Object.entries(each));
  for (const [name, durations] of readings) {
    const route = routeOf(name);
    routes.set(route, [...(routes.get(route) ?? []), ...durations]);
  }
  return routes;
}

/** The `slowest` route, which a list holds at least, and the few of the `rest` after it. PURE. */
function slowestWords([slowest, ...rest]: readonly Route[]): string {
  const others = rest.slice(0, OTHER_ROUTES).map(({ route, p99Ms }) => `${route} ${p99Ms} ms`).join(", ");
  return `slowest ${slowest.route} p99 ${slowest.p99Ms} ms${others === "" ? "" : ` (${others})`}`;
}
