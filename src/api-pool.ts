// @ts-check
/**
 * This module is a leaf that imports nothing but node's own modules: `work-gate.ts` must run before any `pnpm install` or build, and it runs 720 times a day, so it cannot pay the import graph of the module that owns the pool reading.
 * A second copy of the pool reading is refused, because two readers could silently disagree about what "exhausted" looks like.
 */

/**
 * How a budget line reads. A remaining count with no window is not a measurement -- 4000 left with fifty minutes to go and 4000 left with two are different states -- so the reset is always beside it. The gate's refusal has to name WHICH pool refused and WHEN it comes back in absolute terms: a reader arriving at the journal an hour later cannot use "in 52m", because the minutes were counted when the line was written, not when it is read. `resource` and `resetAt` are OPTIONAL, and that is not laxity. Every pool this module READS carries both; a pool built by hand to exercise the rendering does not, and `renderBudget` has never needed either. Optional says exactly that, and it keeps the existing budget-line tests about the words they were written to protect.
 */
export type Pool = {remaining: number, limit: number, used: number, resetInMinutes: number | null, resource?: string | null, resetAt?: string | null};

const MS_PER_MINUTE = 60_000;

/**
 * One pool, from a call made here.
 *
 * @param args the arguments of the `gh` call
 * @param run runs a command and returns its output
 */
export function poolFromHeaders(args: string[], run: (args: string[]) => string): Pool | null {
  return poolFromResponse(rawResponse(args, run));
}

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
  const found = new RegExp(`^${name}:[ \\t]*(.+?)[ \\t]*$`, "im").exec(raw);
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
 * @param args the arguments of the `gh` call
 * @param run runs a command and returns its output
 */
export function rawResponse(args: readonly string[], run: (args: string[]) => string): string | null {
  try {
    return run([...args]) || null;
  } catch (error) {
    return (error as {stdout?: string}).stdout || null;
  }
}

/**
 * The GraphQL pool, read from a query the caller was sending anyway. A query that carries `viewer { login }` and `rateLimit { limit remaining resetAt }`
 * names the account and its budget in the answer it already returns. `rateLimit` is never charged, so this costs nothing, where the probe spends a call and `gh pr list` discards the headers. It is a real call's own answer, and so is not `/rate_limit`, which once reported a full pool during a total outage.
 *
 * `null` when the answer has no usable `rateLimit` (an `errors` answer, a schema change): "could not ask" and "nothing is left" stay apart, as in
 * {@link poolFromResponse}. `account` is `null` when the answer named none.
 *
 * @param data a parsed GraphQL response's `data`
 */
export function poolFromRateLimitField(data: any): { account: string | null; resource: string; remaining: number; limit: number; resetAt: string | null; } | null {
  const field = data?.rateLimit;
  if (!Number.isInteger(field?.remaining) || !Number.isInteger(field?.limit)) return null;
  return {
    account: typeof data?.viewer?.login === "string" ? data.viewer.login : null,
    resource: "graphql",
    remaining: field.remaining,
    limit: field.limit,
    resetAt: typeof field.resetAt === "string" ? field.resetAt : null,
  };
}

/**
 * WHICH ACCOUNT, WHICH POOL, AND WHEN IT COMES BACK -- the three facts a refusal cannot state without a call, for the price of exactly ONE, always.
 *
 * ONE CALL IS THE WHOLE CONTRACT, and it is a real limit rather than a happy accident: a live pool's probe names all three, and a DEAD pool's names the pool and the reset but only a user ID for the account. A refusal reports what this one call said and marks the rest UNREADABLE; it never pays a second point to improve the wording of a line that is already telling the reader how long the org is deaf.
 *
 * `calls` is RETURNED rather than assumed, so the price is counted by the test instead of reasoned about.
 *
 * `probe` is the GraphQL pool's probe, which the code host names (`ticket-port/graphql-pool-probe.ts`): this file sends it through `run` and reads what it answered, and holds no command line of its own.
 *
 * @param options how the probe is sent
 * @param options.run runs a command and returns its output
 * @param options.probe the arguments of the probe the code host names
 */
export function poolDiagnosis({ run, probe }: { run: (args: string[]) => string; probe: readonly string[]; }): { login: string | null; userId: string | null; pool: Pool | null; calls: number; } {
  refuseMissingRun(run);
  const raw = rawResponse(probe, run);
  return {
    login: loginFromResponse(raw),
    userId: userIdFromResponse(raw),
    pool: poolFromResponse(raw),
    calls: 1,
  };
}

function refuseMissingRun(run: unknown) {
  if (typeof run !== "function") {
    throw new Error("poolDiagnosis: no run given -- it is required, because a defaulted one is a live gh "
      + "call (#1405: apiBudget's default reached them on every run of queue-table.test.ts).");
  }
}

/**
 * The user ID a rate-limited response names, or `null`. A dead pool names no login, only the user ID of the account, so the refusal quotes that ID beside an explicit UNREADABLE and never dresses it up as an account name.
 *
 * It is read off the message text, since GitHub puts it nowhere else. A prose match is a fingerprint, not a contract: if GitHub reworded the message this would return `null`, and the line would read a bare `account UNREADABLE`, which is the correct degradation.
 *
 * @param raw the raw response, or null
 */
export function userIdFromResponse(raw: string | null): string | null {
  const body = responseBody(raw);
  const found = body === null ? null : /\buser ID (\d+)/i.exec(body);
  return found ? found[1] : null;
}

/**
 * The response body, or `null` when there is no body to read.
 *
 * The body follows the blank line that ends the headers. Splitting on the FIRST one is what keeps a `\r\n\r\n` inside a body from being read as the separator.
 *
 * @param raw the raw response, or null
 */
function responseBody(raw: string | null): string | null {
  if (!raw) return null;
  const separated = raw.split(/\r?\n\r?\n/);
  return separated.length < 2 ? null : separated.slice(1).join("\n\n");
}

/**
 * The login a `gh ... -i` response names, or `null`.
 *
 * Two spellings, because a response may come from either API: GraphQL answers `{data:{viewer:{login}}}` and REST answers `{login}`. Neither appears on a rate-limited response, which is exactly the case `userIdFromResponse` covers, so `null` here means "this response did not say", never "there is no account". A body that is not JSON names no account, and nothing is logged, because the call that produced it has already written the response to stderr.
 *
 * @param raw the raw response, or null
 */
export function loginFromResponse(raw: string | null): string | null {
  const body = responseBody(raw);
  if (body === null) return null;
  return loginFromBody(body);
}

function loginFromBody(body: string): string | null {
  try {
    return loginNamedBy(JSON.parse(body));
  } catch {
    return null;
  }
}

function loginNamedBy(parsed: { data?: { viewer?: { login?: unknown } }; login?: unknown } | null): string | null {
  const login = parsed?.data?.viewer?.login ?? parsed?.login;
  return typeof login === "string" && login ? login : null;
}

/**
 * The line the journal needs: which account refused, which pool, and when it comes back.
 *
 * EACH FACT MAY BE UNREADABLE ON ITS OWN, and none of them is ever guessed. An instrument that cannot answer must not answer zero: a missing pool prints UNREADABLE, never `0 remaining`, because a reader who takes that for an exhausted pool waits for a reset that is not coming.
 *
 * The login need not come from the probe: a dead response names none, so `work-gate.ts` passes the declared identity, read off disk at no extra call, beside whatever user ID the response itself carried.
 *
 * @param given the facts known so far
 * @param given.login the account's login, or null when none is known
 * @param given.userId the user ID the response named, or null
 * @param given.pool the pool the probe read, or null when it could not be read
 */
export function refusalPoolLine({ login, userId = null, pool }: { login: string | null; userId?: string | null; pool: Pool | null; }): string {
  const account = accountPhrase(login, userId);
  if (pool === null) {
    return `REFUSED ON: ${account}, pool UNREADABLE -- the probe could not be read either, so this tick `
      + "CANNOT say whether the pool is exhausted or something else refused both reads.";
  }
  const verdict = pool.remaining === 0
    ? "THE POOL IS EXHAUSTED: the org is deaf until that reset, and every session on this account shares "
      + "the one counter."
    : "THE POOL IS NOT THE CAUSE -- it has budget left, so something else refused both reads.";
  return `REFUSED ON: ${account}, ${poolPhrase(pool)}. ${verdict}`;
}

/**
 * The pool's counts and its reset window, each number with its word.
 *
 * An absent reset and a null one are the same answer here, since the window is unreadable either way, and a bare `=== null` would print `undefined` for the first. Every number carries its word, as `renderBudget` does, because a bare fraction such as `4961/5000` reads as used-of-limit, and that misreading has frozen sessions before.
 *
 * @param pool the pool the probe read
 */
function poolPhrase(pool: Pool) {
  const window = (pool.resetAt ?? null) === null
    ? "no reset header, so the window is UNREADABLE"
    : `resets at ${pool.resetAt}`
      + (pool.resetInMinutes === null ? "" : ` (${pool.resetInMinutes}m after this line was written)`);
  return `pool ${pool.resource ?? "UNNAMED"}, ${pool.used} used, ${pool.remaining} remaining `
    + `of ${pool.limit}, ${window}`;
}

/**
 * Whose pool refused, as precisely as the one call allows: a login, a user ID marked UNREADABLE, or a bare UNREADABLE.
 *
 * A user ID is never printed without the word UNREADABLE beside it, since an unqualified ID reads like an account name to the session that has to act on it. With a user ID and no login, the phrase says that the account was not named and which ID the response did carry. A login and a user ID can both arrive, because the declared login and the user ID the response named are different questions, so both are printed rather than one replacing the other.
 *
 * @param login the account's login, or null when none is known
 * @param userId the user ID the response named, or null
 */
function accountPhrase(login: string | null, userId: string | null): string {
  if (login !== null && userId !== null) return `account ${login} (user ID ${userId})`;
  if (login !== null) return `account ${login}`;
  return userId === null ? "account UNREADABLE" : `account UNREADABLE (user ID ${userId})`;
}
