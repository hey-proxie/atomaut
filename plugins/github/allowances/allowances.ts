/**
 * What is left of each hourly allowance of each App, read off the response head of one real call for each (HEY-692). `gh api rate_limit` is not asked: its counts are wrong for these tokens. A head that comes back with a refusal is a reading too.
 * @module
 */
import type { AllowanceAccount, AllowancePool, AllowanceReading } from "../../../src/plugins/contracts/allowances.types.ts";
import type { PluginDependencies } from "../../../src/plugins/manifest.ts";
import { responseOf } from "../call-refusals/call-refusals.ts";
import type { Read } from "./allowances.types.ts";

const TIMEOUT_MS = 10_000;

/** The smallest call of each allowance. The REST one is one an installation's token may make. */
const CALLS: Readonly<Record<AllowancePool, readonly string[]>> = {
  graphql: ["api", "-i", "graphql", "-f", "query={viewer{login}}"],
  rest: ["api", "-i", "installation/repositories?per_page=1"],
};

/**
 * The reader of the allowances.
 * @param dependencies the plugin's dependencies, counting their calls
 */
export function allowanceReadsOf(dependencies: PluginDependencies) {
  const run = dependencies.execAsync;
  return async (accounts: readonly AllowanceAccount[]): Promise<readonly AllowanceReading[]> =>
    Promise.all(accounts.flatMap((account) => account.pools.map((pool) => readOne({ run, account, pool }))));
}

async function readOne({ run, account: { app, env }, pool }: Read): Promise<AllowanceReading> {
  const answer = await run("gh", CALLS[pool], { timeoutMs: TIMEOUT_MS, env });
  const headers = responseOf(answer.stdout)?.headers;
  const [left, limit, reset] = ["remaining", "limit", "reset"].map((name) => Number(headers?.get(`x-ratelimit-${name}`) ?? NaN));
  return [left, limit, reset].every((value) => Number.isFinite(value)) && limit > 0 ? { app, pool, left, limit, resetsAt: reset * 1000 } : { app, pool, left: null };
}
