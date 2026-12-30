import type { Reply } from "./github-api.types.ts";

export const HTTP_FORBIDDEN = 403;
const HTTP_TOO_MANY = 429;

/** The shortest wait GitHub documents for a refusal that names no time (a secondary limit). */
export const UNTIMED_WAIT_MS = 60_000;

/** How a refusal for a rate limit is said, wherever one is met, until `untilMs` (epoch ms); {@link rateLimitedUntilIn} reads the time back. */
export const rateLimitedWords = (untilMs: number): string => `rate limited, retry after ${new Date(untilMs).toISOString().replace(/\.\d{3}Z$/, "Z")}`;

/** The time {@link rateLimitedWords} put in `text`, or null when it holds none. */
export const rateLimitedUntilIn = (text: string): string | null => /rate limited, retry after (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)/.exec(text)?.[1] ?? null;

/** Whether the refused `reply` of `body` is a rate limit: a 429, any status that says so, or a 403 with nothing left. The failure keeps GitHub's own words beside the time, since the wrapper's retry queue reads them. */
export const isRateLimited = (reply: Reply, body: string): boolean =>
  reply.status === HTTP_TOO_MANY || /rate limit/i.test(body) || (reply.status === HTTP_FORBIDDEN && reply.headers?.get("x-ratelimit-remaining") === "0");

/** When a rate-limited `reply` says to ask again, in epoch ms: after its `retry-after` seconds, else at its `x-ratelimit-reset`, else in {@link UNTIMED_WAIT_MS}. */
export function retryTime(reply: Reply): number {
  const [after, reset] = ["retry-after", "x-ratelimit-reset"].map((name) => Number(reply.headers?.get(name) ?? NaN) * 1000);
  if (Number.isFinite(after)) return Date.now() + after;
  return Number.isFinite(reset) ? reset : Date.now() + UNTIMED_WAIT_MS;
}
