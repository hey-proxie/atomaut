/**
 * How a budget line reads. A remaining count with no window is not a measurement -- 4000 left with fifty minutes to go and 4000 left with two are different states -- so the reset is always beside it. The gate's refusal has to name WHICH pool refused and WHEN it comes back in absolute terms: a reader arriving at the journal an hour later cannot use "in 52m", because the minutes were counted when the line was written, not when it is read. Every pool this module READS carries both `resource` and `resetAt`; a pool built by hand to exercise the rendering gives null for them, and `renderBudget` has never needed either.
 */
export type Pool = {remaining: number, limit: number, used: number, resetInMinutes: number | null, resource: string | null, resetAt: string | null};

/** Runs a `gh` command with the given arguments and returns its output. */
export type CommandRunner = (commandArguments: string[]) => string;

/** The output a failed command still wrote, which carries the rate-limit headers when the call exhausted the pool. */
export type FailedRunOutput = {stdout?: string};

/** The GraphQL pool, read from the `rateLimit` field of an answer the caller was sending anyway. */
export type GraphqlPoolReading = { account: string | null; resource: string; remaining: number; limit: number; resetAt: string | null; };

/** A GraphQL response's `data`, as far as the account and its budget are read from it. */
export type RateLimitAnswer = { viewer?: { login?: unknown }; rateLimit?: { limit?: unknown; remaining?: unknown; resetAt?: unknown } };
