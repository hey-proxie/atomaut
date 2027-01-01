/**
 * `GET /api/retro?since=<epoch ms>&until=<epoch ms>` and `GET /api/retro/news` (HEY-440). Read only: the routes write nothing beyond their own files under `tickets/`, and file nothing. The ticket hook refuses a run that calls them itself.
 */
import { attempt, attemptAsync, messageOf } from "../../lib/attempt.ts";
import type { Answer } from "../board-routes/index.types.ts";
import type { PriceRow } from "../outcomes/index.types.ts";
import { pricesOf } from "../outcomes/prices-config.ts";
import { pricesNow } from "../outcomes/route.ts";
import { log } from "../pool/pool-state.ts";
import { retroAnswer } from "./figures.ts";
import type { RetroAnswer, ScorecardReads, Window } from "./figures.types.ts";
import { byDeadline } from "./host-reads.ts";
import { keepAnswer } from "./kept-answers.ts";
import { newsOf, shownNews } from "./news.ts";
import type { NewsRead } from "./news.types.ts";
import { DAY_MS } from "./record.ts";
import type { News, Refused, RetroRouteDependencies, RetroRouteRequest, ScorecardAsk, Served } from "./route.types.ts";
import { readSources } from "./sources.ts";

/** How long the code host has of the 20 seconds the whole answer ends within. */
export const HOST_MS = 15_000;
export const DEFAULT_DAYS = 7;
/** The furthest `since` reaches back, so that the period before is still in the record. */
export const MAX_DAYS = 17;
/** For a caller that asked for exactly the limit, a moment before this clock was read. */
const SLACK_MS = 300_000;
/** How often the news is worked out. */
const NEWS_EVERY_MS = 3_600_000;

const NEWS = new Map<string, News>();

const timer = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms).unref(); });

/** The route's answer to the `method`, `path` and `query` asked of `dependencies`, or undefined for any other request and on a board with no state directory. */
export async function retroRoute(dependencies: RetroRouteDependencies, { method, path, query }: RetroRouteRequest): Promise<Answer | undefined> {
  const isAsked = method === "GET" && (path === "/api/retro" || path === "/api/retro/news");
  if (!isAsked || dependencies.stateDir === undefined) return undefined;
  const served = { ...dependencies, stateDir: dependencies.stateDir };
  if (path === "/api/retro/news") return [200, newsRead(served)];
  const period = periodOf(query, served.now());
  return "error" in period ? [400, period] : [200, await retroOf(served, period, () => scorecardReadsOf(served))];
}

/** The news of `served`: nothing, and nothing written, before the first working-out is done. */
function newsRead(served: Served): NewsRead {
  const { worked } = freshen(served);
  return { items: worked === null ? [] : shownNews(served.stateDir, worked, served.now()) };
}

/** The period `query` names at `now`, or why it names none. PURE. */
function periodOf(query: URLSearchParams, now: number): Window | Refused {
  const since = Number(query.get("since") ?? now - DEFAULT_DAYS * DAY_MS);
  const until = Number(query.get("until") ?? now);
  const furthest = MAX_DAYS * DAY_MS + SLACK_MS;
  if (!Number.isFinite(since) || since < now - furthest) return { error: `since must be a time at most ${MAX_DAYS} days back` };
  if (!Number.isFinite(until) || until <= since || until - since > furthest) return { error: `until must be a time after since, at most ${MAX_DAYS} days after it` };
  return { since, until };
}

/** The answer of `served` for `period`, with the code host given {@link HOST_MS}, and the scorecard where `scored` says what it reads. */
export async function retroOf(served: Served, period: Window, scored?: ScorecardAsk): Promise<RetroAnswer> {
  const clock = { now: served.now, wait: served.wait ?? timer };
  const deadline = clock.now() + HOST_MS;
  const repositories = await byDeadline(served.repositories, { clock, deadline });
  const sources = await readSources({ codeHost: served.codeHost, repositories: repositories ?? [], stateDir: served.stateDir, clock, deadline }, period);
  return retroAnswer({ ...sources, ...(scored !== undefined && { scorecardReads: scored() }) }, period);
}

/** What the scorecard of `served` reads besides the retro's own sources. */
const scorecardReadsOf = (served: Served): ScorecardReads => ({ queue: served.queue?.() ?? null, prices: pricesOrNone(served.settings?.hostPath) });

/** The prices of the host file at `hostPath`, the published ones on a board that names no file, or null when they cannot be read. */
function pricesOrNone(hostPath: string | undefined): readonly PriceRow[] | null {
  const read = attempt(() => (hostPath === undefined ? pricesOf(undefined) : pricesNow(hostPath)));
  if (read.ok) return read.value;
  log(`the retro's cost figures are left unknown: ${messageOf(read.error).split("\n", 1)[0]}`);
  return null;
}

/** Work the news of `served` out in the background when the last time is an hour or more ago. */
function freshen(served: Served): News {
  const now = served.now();
  const held = NEWS.get(served.stateDir) ?? { began: -Infinity, worked: null };
  if (now - held.began < NEWS_EVERY_MS) return held;
  const next: News = { began: now, worked: held.worked };
  NEWS.set(served.stateDir, next);
  void workOut(served, next);
  return next;
}

async function workOut(served: Served, into: News): Promise<void> {
  const now = served.now();
  const done = await attemptAsync(() => retroOf(served, { since: now - DEFAULT_DAYS * DAY_MS, until: now }));
  if (done.ok) {
    keepAnswer(served.stateDir, done.value);
    Object.assign(into, { worked: { items: newsOf(done.value), isWhole: done.value.isWhole } });
  } else log(`the retro's news could not be worked out: ${messageOf(done.error).split("\n", 1)[0]}`);
}
