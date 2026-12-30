// @ts-check
/**
 * The watchdog's question to the instance: `/api/health`, and whether what it answered can be read as figures. An answer that cannot be read is not an answer.
 */
import type { HealthFigures } from "../instance-health/health-figures.types.ts";
import { receivedFigures } from "../instance-health/received-figures.ts";
import type { ErrorWithCause, FiguresBody, FillBody, HealthBody, Probe, ProbeOptions } from "../watchdog.types.ts";

export const seconds = (ms: number): string => `${Math.round(ms / 1000)} s`;

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

const isNumberOrNull = (value: unknown): boolean => value === null || isNumber(value);

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;

/** The answers of an instance that is up and will not let the asker in: unauthorised and forbidden. */
const REFUSALS: ReadonlySet<number> = new Set([401, 403]);

/**
 * `/api/health` of the instance on `port`, waiting at most `timeoutMs`, asked with the board's `key` (the route answers only to it). Never throws.
 *
 * @param port the port the instance listens on
 * @param timeoutMs how long to wait for the answer, in ms
 * @param options the fetch to ask with, and the board's key
 * @param options.fetchImpl the fetch that asks; the global one by default
 * @param options.key the board's key, sent as the route's token; left out, none is sent
 */
export async function probeHealth(port: number, timeoutMs: number, options: ProbeOptions = {}): Promise<Probe> {
  const { fetchImpl = fetch, key } = options;
  try {
    const response = await fetchImpl(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(timeoutMs), ...(key !== undefined && { headers: { "x-ticket-token": key } }) });
    return await probeOfResponse(response);
  } catch (error) {
    return { kind: "unanswered", why: whyOf(error, timeoutMs) };
  }
}

async function probeOfResponse(response: Response): Promise<Probe> {
  if (REFUSALS.has(response.status)) return { kind: "refused", why: `it answered ${response.status}` };
  if (!response.ok) return { kind: "unanswered", why: `it answered ${response.status}` };
  return answerOf(await response.json() as HealthBody | null);
}

/**
 * What the body of an answered `/api/health` says: the answer when its figures are figures with a readable age, and an unanswered verdict otherwise. Figures that are there but not
 * figures are not an answer: read as healthy, they would hold back every restart (A11-363 review). The figures are as old as the snapshot: figures with no readable age could be any
 * age, and read as fresh they would hold back a restart. An instance from before the figures sends neither.
 *
 * @param body the body as `response.json()` answered it
 */
function answerOf(body: HealthBody | null): Probe {
  const figures = body?.figures ?? null;
  if (figures !== null && !isHealthFigures(figures)) return { kind: "unanswered", why: "it answered with figures the watchdog cannot read" };
  const age = body?.boardSnapshotAgeMs;
  if (figures !== null && !isNumber(age)) return { kind: "unanswered", why: "it answered figures without a readable snapshot age" };
  return { kind: "answered", health: { boardSnapshotAgeMs: isNumber(age) ? age : 0, figures: figures === null ? null : receivedFigures(figures) } };
}

/**
 * Why the probe got no answer: a timeout is named with the wait it ran out, and anything else as what it said.
 *
 * @param error what the fetch threw
 * @param timeoutMs how long the probe waited
 */
function whyOf(error: unknown, timeoutMs: number): string {
  const cause = (error as ErrorWithCause).cause?.code;
  return (error as Error)?.name === "TimeoutError" ? `no answer within ${seconds(timeoutMs)}` : `${cause ?? String((error as Error)?.message ?? error)}`;
}

/** Whether `value` has every figure `judgeFigures` reads, each a finite number (or null where the figure may be absent). PURE. */
export function isHealthFigures(value: unknown): value is HealthFigures {
  const figures = value as FiguresBody | null;
  if (typeof figures !== "object" || figures === null || !isNumber(figures.uptimeMs)) return false;
  const { fill, runs } = figures;
  if (!isObject(fill) || !isObject(runs) || !hasReadableFill(fill)) return false;
  return hasReadableOptionalRuns(runs) && isNumberOrNull(runs.sinceLastStartMs) && isNumber(runs.startable) && isNumber(runs.freeSlots) && isNumber(runs.starting) && isNumberOrNull(runs.oldestStartingMs);
}

/** Whether the `fill` figure has the number and the field `judgeFigures` reads from it (HEY-49). PURE. */
function hasReadableFill(fill: FillBody): boolean {
  return isNumberOrNull(fill.sinceLastCompletedMs) && fill.lastEarlyReturn !== undefined;
}

/** Whether the figures of `runs` that an older instance leaves out (`startableForMs`, `queued`) are numbers when they are there (HEY-49). PURE. */
function hasReadableOptionalRuns(runs: Record<string, unknown>): boolean {
  return (runs.startableForMs === undefined || isNumberOrNull(runs.startableForMs)) && (runs.queued === undefined || isNumber(runs.queued));
}
