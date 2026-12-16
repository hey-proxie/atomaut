// @ts-check
/**
 * The doctor's "event loop" and "page reads" rows (HEY-28), from the minutes the instance wrote in its state (`ticket-mode/loop-minutes.ts`). PURE over the file's text and the clock.
 *
 * AN HOUR WITH NOTHING TO JUDGE PRINTS NEITHER ROW. The board's `doctor` window reads a missing row as a source it could not read, so an hour with no run live is never a pass. A "live-run hour" row says why the others
 * are missing; its name holds neither of theirs, since the window finds a row by its name.
 *
 * A FAILING ROW SAYS WHEN ITS LATEST SLOW MINUTE ENDED (`at`). The row looks back an hour, so a window that has just begun would otherwise fail on minutes from before it.
 */
import { parseMinutes, type LoopMinute } from "../ticket-mode/loop-minutes.ts";
import type { Check } from "./doctor.ts";

const HOUR_MS = 60 * 60_000;
/** A minute with a run live whose request-thread p99 is this or more fails the "event loop" row. */
const LOOP_LIMIT_MS = 100;
/** A route whose p99 over the hour is this or more fails the "page reads" row. */
const READ_LIMIT_MS = 200;
/** How many routes after the slowest the "page reads" row names. */
const OTHER_ROUTES = 3;

type Route = Readonly<{ route: string; count: number; p99Ms: number }>;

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
  const worst = live.reduce((most, minute) => (minute.p99Ms > most.p99Ms ? minute : most));
  return judged("event loop", {
    failedAt: latest(live.filter((minute) => minute.p99Ms >= LOOP_LIMIT_MS)),
    detail: `worst request-thread p99 ${worst.p99Ms} ms at ${clock(worst.at)}, over ${counted(live.length, "minute")} with a run live in the last hour`,
    fix: "`GET /api/health` names the calls that held the loop (`blocking`): file a ticket naming the call sites",
  });
}

/** The row of `name` that says `detail`: `ok` when nothing failed it, else with its `fix` and, as its `at`, when the latest thing that did was (`failedAt`). PURE. */
const judged = (name: string, { failedAt, detail, fix }: Readonly<{ failedAt: number | undefined; detail: string; fix: string }>): Check =>
  (failedAt === undefined ? { name, ok: true, detail, fix: null } : { name, ok: false, detail, fix, at: failedAt });

/** When the last of `minutes` ended, or undefined for none. PURE. */
const latest = (minutes: readonly LoopMinute[]): number | undefined => (minutes.length === 0 ? undefined : Math.max(...minutes.map((minute) => minute.at)));

/** The time of day of `at`, to the minute, in UTC. PURE. */
export const clock = (at: number): string => `${new Date(at).toISOString().slice(11, 16)}Z`;

/** `count` of `one`, in the plural unless it is one. PURE. */
export const counted = (count: number, one: string): string => `${count} ${one}${count === 1 ? "" : "s"}`;

/** Each route's p99 over every read of `minutes`, the slowest first. PURE. */
function pageReadsRow(minutes: readonly LoopMinute[]): Check {
  const routes = routesOf(minutes);
  if (routes.length === 0) return unmeasured("no page read in the last hour, so page reads are not measured");
  const slow = routes.filter((route) => route.p99Ms >= READ_LIMIT_MS);
  return judged("page reads", {
    failedAt: latest(minutes.filter((minute) => hadSlowRead(minute, slow))),
    detail: `${slowestWords(routes)}, ${counted(routes.reduce((sum, { count }) => sum + count, 0), "read")} in the last hour`,
    fix: "the request thread answers this route too slowly: file a ticket naming it",
  });
}

/** Whether `minute` holds a read of one of `routes` that took the limit or more. PURE. */
const hadSlowRead = (minute: LoopMinute, routes: readonly Route[]): boolean => routes.some(({ route }) => minute.reads[route]?.some((ms) => ms >= READ_LIMIT_MS));

/** The routes read in `minutes`, the slowest p99 first. PURE. */
function routesOf(minutes: readonly LoopMinute[]): Route[] {
  return [...durationsByRoute(minutes)].map(([route, durations]) => ({ route, count: durations.length, p99Ms: nearestRank(durations, 0.99) })).sort((a, b) => b.p99Ms - a.p99Ms);
}

/** Every duration of `minutes`, by route. PURE. */
function durationsByRoute(minutes: readonly LoopMinute[]): Map<string, number[]> {
  const routes = new Map<string, number[]>();
  for (const [route, durations] of minutes.flatMap((minute) => Object.entries(minute.reads))) routes.set(route, [...(routes.get(route) ?? []), ...durations]);
  return routes;
}

/** The nearest rank of `share` (0.99 is the p99) in `durations`, which holds at least one: the smallest with that share of them at or below it. PURE. */
export const nearestRank = (durations: readonly number[], share: number): number => [...durations].sort((a, b) => a - b)[Math.ceil(durations.length * share) - 1];

/** The `slowest` route, which a list holds at least, and the few of the `rest` after it. PURE. */
function slowestWords([slowest, ...rest]: readonly Route[]): string {
  const others = rest.slice(0, OTHER_ROUTES).map(({ route, p99Ms }) => `${route} ${p99Ms} ms`).join(", ");
  return `slowest ${slowest.route} p99 ${slowest.p99Ms} ms${others === "" ? "" : ` (${others})`}`;
}
