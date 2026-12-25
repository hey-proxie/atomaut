/**
 * How a budget line reads. A remaining count with no window is not a measurement -- 4000 left with fifty minutes to go and 4000 left with two are different states -- so the reset is always beside it. The gate's refusal has to name WHICH pool refused and WHEN it comes back in absolute terms: a reader arriving at the journal an hour later cannot use "in 52m", because the minutes were counted when the line was written, not when it is read. `resource` and `resetAt` are OPTIONAL, and that is not laxity. Every pool this module READS carries both; a pool built by hand to exercise the rendering does not, and `renderBudget` has never needed either. Optional says exactly that, and it keeps the existing budget-line tests about the words they were written to protect.
 */
export type Pool = {remaining: number, limit: number, used: number, resetInMinutes: number | null, resource?: string | null, resetAt?: string | null};

/** Runs a `gh` command with the given arguments and returns its output. */
export type CommandRunner = (commandArguments: string[]) => string;

/** The output a failed command still wrote, which carries the rate-limit headers when the call exhausted the pool. */
export type FailedRunOutput = {stdout?: string};

/** The GraphQL pool, read from the `rateLimit` field of an answer the caller was sending anyway. */
export type GraphqlPoolReading = { account: string | null; resource: string; remaining: number; limit: number; resetAt: string | null; };

/** The inputs of {@link poolDiagnosis}: how the probe is run and what it sends. */
export type PoolDiagnosisOptions = { run: CommandRunner; probe: readonly string[]; };

/** Who a probe named, and the pool it read: the login, the user ID, the pool, and the calls made. */
export type PoolDiagnosis = { login: string | null; userId: string | null; pool: Pool | null; calls: number; };

/** The parts of a `gh` answer that may name an account: GraphQL's `data.viewer.login`, or REST's `login`. */
export type LoginBody = { data?: { viewer?: { login?: unknown } }; login?: unknown };

/** The facts a refusal line states: the account, its user ID, and the pool the probe read. */
export type RefusalFacts = { login: string | null; userId?: string | null; pool: Pool | null; };
