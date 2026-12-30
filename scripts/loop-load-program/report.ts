/**
 * Whether a run passes, and the result as a person reads it.
 */

import { HOLD_MS } from "../../src/ticket-mode/instance-health/health-figures.ts";
import type { RequestHealthView } from "../../src/ticket-mode/instance-health/health-route.types.ts";
import type { LoopReading } from "../../src/ticket-mode/instance-health/loop-delay.types.ts";
import { GH_SECONDS, HERDR_SECONDS, SWEEP_MS } from "../loop/loop-load-stand-ins.ts";
import { READS_FOR_MS,ROUNDS } from "./reads.ts";
import type { Health, RouteTimes } from "./reads.types.ts";
import type { Result } from "./report.types.ts";
import { BOARD_THREAD_ROUTES } from "./routes.ts";

/** A route whose p99 is this or more fails the run: the ticket's bound on a read. */
export const READ_LIMIT_MS = 200;

/**
 * How many synchronous spawns the request thread made after it listened: 0 for an instance with one thread, which counts none. PURE.
 * @param health the instance's health answer, or null when it gave none
 */
const syncCallsOf = (health: Health | null): number => (health !== null && "requestThreadSyncCalls" in health ? health.requestThreadSyncCalls : 0);

/**
 * Whether a run passes: every round made, every route the request thread answers under READ_LIMIT_MS at p99, no synchronous spawn on the request thread, and no hold of the board thread's loop: the figure the board watches
 * (`syncHolds.lastHour`, under 10 an hour) is 0 here, since the stand-ins are slower than `HOLD_MS` and any synchronous call the passes make would be counted. PURE.
 * @param routes each read route's times and statuses
 * @param health the instance's last health answer, or null
 * @param rounds how many rounds were made
 */
export function isPassing(routes: readonly RouteTimes[], health: Health | null, rounds: number): boolean {
  const bounded = routes.filter((route) => !BOARD_THREAD_ROUTES.includes(route.route));
  return rounds === ROUNDS && bounded.every((route) => route.p99Ms < READ_LIMIT_MS) && syncCallsOf(health) === 0 && syncHoldsOf(health) === 0;
}

/**
 * How many synchronous calls held the board thread's loop for `HOLD_MS` or more, as `/api/health` counts them (`syncHolds.lastHour`), or null when the health carries no such figure yet. PURE.
 * @param health the instance's last health answer, or null
 */
export function syncHoldsOf(health: Health | null): number | null {
  if (health === null) return null;
  return "figures" in health ? (health.figures?.syncHolds.lastHour ?? null) : health.measured.holds;
}

/**
 * The result as a person reads it: a line per route, the loop's reading and the worst sites. PURE.
 * @param result the run's result
 * @param result.routes each read route's times and statuses
 * @param result.health the instance's last health answer, or null
 * @param result.rounds how many rounds were made
 * @param result.ghCalls how many `gh` calls the sweeps made
 * @param result.pass whether the run passed
 */
export function report({ routes, health, rounds, ghCalls, pass }: Result): string {
  const sites = (health?.blocking.slice(0, 5) ?? []).map((site) => `  ${site.site} (${site.program}): ${site.count} calls, ${site.totalMs} ms in all, the longest ${site.maxMs} ms`);
  const lines = [
    `${rounds} of ${ROUNDS} rounds of every read in ${READS_FOR_MS / 1000} s, with a ${GH_SECONDS} s gh, a ${HERDR_SECONDS * 1000} ms herdr and the sweeps every ${SWEEP_MS} ms (${ghCalls} gh calls):`, "",
    "route                     p50 ms   p99 ms   max ms   status",
    ...routeLines(routes),
    "", ...loopLines(health),
    "", "the five sites that held the board loop the longest:", ...sites,
    "", verdictLine({ pass }),
  ];
  return `${lines.join("\n")}\n`;
}

/**
 * The last line of a report: whether the run passed, and what it measured.
 * @param result the run's result, whose `pass` says whether it passed
 */
function verdictLine(result: Pick<Result, "pass">): string {
  return result.pass ? `PASS: every read the request thread answers has a p99 under ${READ_LIMIT_MS} ms, it spawned nothing synchronously, and the board thread held its loop ${HOLD_MS} ms or more 0 times`
      : `FAIL: a read's p99 is ${READ_LIMIT_MS} ms or more, the request thread spawned synchronously, the board thread held its loop (syncHolds.lastHour is not 0), or the rounds did not all fit in ${READS_FOR_MS / 1000} s`;
}

function routeLines(routes: readonly RouteTimes[]): string[] {
  const lines: string[] = [];
  for (const { route, p50Ms, p99Ms, maxMs, statuses } of routes) {
    const mark = BOARD_THREAD_ROUTES.includes(route) ? "   board thread, not bounded" : (p99Ms >= READ_LIMIT_MS ? "   OVER" : "");
    lines.push(`${route.padEnd(25)} ${String(p50Ms).padStart(6)}   ${String(p99Ms).padStart(6)}   ${String(maxMs).padStart(6)}   ${statuses.join(",")}${mark}`);
  }
  return lines;
}

/**
 * One line of a loop's reading: its p50, p99 and max, and the window it was read over. PURE.
 * @param name what the loop is called in the line
 * @param loop the loop's reading
 */
const loopLine = (name: string, loop: LoopReading): string => `${name}: p50 ${loop.p50Ms} ms, p99 ${loop.p99Ms} ms, max ${loop.maxMs} ms over ${Math.round(loop.windowMs / 1000)} s`;

/**
 * The loop lines of a health answer: the request thread's and the board thread's, or the one thread's. PURE.
 * @param health the instance's last health answer, or null
 */
function loopLines(health: Health | null): string[] {
  if (health === null) return ["the instance answered no /api/health"];
  if (!("requests" in health.loop)) return [loopLine("the instance's loop", health.loop.board)];
  const split = health as RequestHealthView;
  return [loopLine("the request thread's loop", split.loop.requests), loopLine("the board thread's loop", split.loop.board),
    `the board snapshot was ${split.boardSnapshotAgeMs} ms old; the request thread made ${split.requestThreadSyncCalls} synchronous spawns after it listened`,
    `the board thread held its loop ${syncHoldsOf(health) ?? "an unread number of"} times for ${HOLD_MS} ms or more (syncHolds.lastHour)`];
}
