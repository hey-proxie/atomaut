// @ts-check
import type { CommandRunner, FailedRunOutput, GraphqlPoolReading, Pool, RateLimitAnswer } from "./api-pool.types.ts";
export type { Pool } from "./api-pool.types.ts";
/**
 * This module is a leaf that imports nothing but node's own modules: `work-gate.ts` must run before any `pnpm install` or build, and it runs 720 times a day, so it cannot pay the import graph of the module that owns the pool reading.
 * A second copy of the pool reading is refused, because two readers could silently disagree about what "exhausted" looks like.
 */

const MS_PER_MINUTE = 60_000;

/**
 * One pool, read from the `X-Ratelimit-*` headers of a real call. `null` when there is no response or the
 * headers cannot be parsed -- NEVER a zero, because "I could not ask" and "nothing is left" are the two
 * states this whole module exists to keep apart. The pool names itself: it is read off the response, not the arguments, because a reading from the wrong pool has cost sessions a cycle.
 *
 * @param raw the raw response, or null when there was none
 * @param now the time in milliseconds, used to turn the reset into minutes
 */
export function poolFromResponse(raw: string | null, now: number = Date.now()): Pool | null {
  if (!raw) return null;
  const remaining = numericHeader(raw, "X-Ratelimit-Remaining");
  const limit = numericHeader(raw, "X-Ratelimit-Limit");
  if (remaining === null || limit === null) return null;
  return {
    remaining, limit, used: limit - remaining,
    resource: header(raw, "X-Ratelimit-Resource"),
    ...resetFields(numericHeader(raw, "X-Ratelimit-Reset"), now),
  };
}

function resetFields(reset: number | null, now: number) {
  return {
    resetAt: reset === null ? null : new Date(reset * 1000).toISOString(),
    resetInMinutes: reset === null ? null : Math.max(0, Math.round((reset * 1000 - now) / MS_PER_MINUTE)),
  };
}

/**
 * The value of one response header, or `null` when the response has no such header.
 *
 * @param raw the raw response
 * @param name the header's name, matched without regard to case
 */
function header(raw: string, name: string): string | null {
  const found = new RegExp(String.raw`^${name}:[ \t]*(.+?)[ \t]*$`, "im").exec(raw);
  return found ? found[1] : null;
}

/**
 * The value of one numeric response header, or `null` when it is absent or not a whole number.
 *
 * @param raw the raw response
 * @param name the header's name, matched without regard to case
 */
function numericHeader(raw: string, name: string): number | null {
  const value = header(raw, name);
  return value !== null && /^\d+$/.test(value) ? Number(value) : null;
}

/**
 * One `gh ... -i` call's raw response, whether or not the call succeeded, or `null` when there is no response at all.
 *
 * The response is read even when the call fails, because the rate-limit headers come back on the failing call that exhausts the pool. Reading only successful calls would report that alarming state as no state.
 *
 * @param commandArguments the arguments of the `gh` call
 * @param run runs a command and returns its output
 */
export function rawResponse(commandArguments: readonly string[], run: CommandRunner): string | null {
  try {
    return run([...commandArguments]) || null;
  } catch (error) {
    return (error as FailedRunOutput).stdout || null;
  }
}

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value);

/**
 * The GraphQL pool, read from a query the caller was sending anyway. A query that carries `viewer { login }` and `rateLimit { limit remaining resetAt }`
 * names the account and its budget in the answer it already returns. `rateLimit` is never charged, so this costs nothing, where the probe spends a call and `gh pr list` discards the headers. It is a real call's own answer, and so is not `/rate_limit`, which once reported a full pool during a total outage.
 *
 * `null` when the answer has no usable `rateLimit` (an `errors` answer, a schema change): "could not ask" and "nothing is left" stay apart, as in
 * {@link poolFromResponse}. `account` is `null` when the answer named none.
 *
 * @param data a parsed GraphQL response's `data`
 */
export function poolFromRateLimitField(data: RateLimitAnswer | null): GraphqlPoolReading | null {
  const field = data?.rateLimit;
  if (!isCount(field?.remaining) || !isCount(field?.limit)) return null;
  return {
    account: typeof data?.viewer?.login === "string" ? data.viewer.login : null,
    resource: "graphql",
    remaining: field.remaining,
    limit: field.limit,
    resetAt: typeof field.resetAt === "string" ? field.resetAt : null,
  };
}
