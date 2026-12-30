/**
 * The timed reads: one read, and rounds of every read route at once.
 */

import { BOARD_KEY } from "../loop/loop-load-stand-ins.ts";
import type { AnsweredRead,Health, ReadAnswer, ReadTimes, RoundLimits, RoundsRead, RouteTimes } from "./reads.types.ts";
import { ROUTES } from "./routes.ts";
import { sleep } from "./wait.ts";

export const ROUNDS = 20;

const ROUND_GAP_MS = 250;

/** No round starts after this long, so a run against an instance that holds every read still ends within its caller's few minutes: it then fails, with the rounds it made. */
export const READS_FOR_MS = 90_000;

/** A read that takes this long is given up on, and counts as this long with no answer. */
const READ_TIMEOUT_MS = 15_000;

const round = (ms: number): number => Math.round(ms);

/**
 * Every read route's times and statuses over up to `rounds` rounds, each round all at once, the last health the instance answered, and how many rounds were made. No round
 * starts after `forMs`.
 * @param port the instance's port
 * @param options the round limits
 * @param options.rounds the most rounds to make
 * @param options.forMs no round starts after this many ms
 */
export async function readRounds(port: number, { rounds = ROUNDS, forMs = READS_FOR_MS }: Partial<RoundLimits> = {}): Promise<RoundsRead> {
  const times: ReadTimes = new Map(ROUTES.map((route) => [route, { ms: [], statuses: [] }]));
  let health: Health | null = null;
  const until = Date.now() + forMs;
  let done = 0;
  for (; done < rounds && Date.now() < until; done += 1) {
    health = await readRound(port, times, health);
    await sleep(ROUND_GAP_MS);
  }
  const routes = routeTimesOf(times);
  return { routes, health, rounds: done };
}

function routeTimesOf(times: ReadTimes): RouteTimes[] {
  return ROUTES.map((route) => {
    const { ms, statuses } = times.get(route) ?? { ms: [], statuses: [] };
    return { route, p50Ms: round(percentile(ms, 50)), p99Ms: round(percentile(ms, 99)), maxMs: round(Math.max(...ms)), statuses: [...new Set(statuses)] };
  });
}

type TimedRead = Awaited<ReturnType<typeof timedRead>>;

/** Reads every route at once into `times`, and answers the health `port` gave, or `lastHealth` when this round got none. */
async function readRound(port: number, times: ReadTimes, lastHealth: Health | null): Promise<Health | null> {
  const reads = await Promise.all(ROUTES.map(async (route) => [route, await timedRead(port, route)] as const));
  let health = lastHealth;
  for (const [route, read] of reads) {
    recordRead(times, route, read);
    if (route === "/api/health" && read.status === 200) health = JSON.parse(read.body) as Health;
  }
  return health;
}

function recordRead(times: ReadTimes, route: string, read: TimedRead): void {
  times.get(route)?.ms.push(read.ms);
  times.get(route)?.statuses.push(read.status);
}

/**
 * The nearest-rank percentile of `values`. PURE.
 * @param values the numbers to rank
 * @param percent the percentile, from 0 to 100
 */
export function percentile(values: readonly number[], percent: number): number {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted.length === 0 ? 0 : sorted[Math.min(sorted.length - 1, Math.ceil((percent / 100) * sorted.length) - 1)];
}

/**
 * One timed read: how long it took in ms, and its status (0 when no answer came).
 * @param port the instance's port
 * @param path the route to read, after the host and port
 */
export async function timedRead(port: number, path: string): Promise<ReadAnswer> {
  const started = performance.now();
  try {
    return await answeredRead(`http://127.0.0.1:${port}${path}`, started);
  } catch (error) {
    return { ms: performance.now() - started, status: 0, body: "", error: describeReadError(error) };
  }
}

/** What a failed read was, for `error`: the error's name, and its `code` where fetch nests it in `cause` (`ECONNREFUSED`, or `TimeoutError` for the read's limit). PURE. */
export function describeReadError(error: unknown): string {
  const name = Error.isError(error) ? error.name : "Error";
  const cause: unknown = Error.isError(error) ? error.cause : undefined;
  const code = typeof cause === "object" && cause !== null && "code" in cause ? String(cause.code) : "";
  return code === "" ? name : `${name} ${code}`;
}

async function answeredRead(url: string, started: number): Promise<AnsweredRead> {
  const response = await fetch(url, { headers: { "x-ticket-token": BOARD_KEY }, signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
  const body = await response.text();
  return { ms: performance.now() - started, status: response.status, body };
}
