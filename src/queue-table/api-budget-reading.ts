/**
 * The API budget this table spends, read from the response headers, and the lines that report it: what is left in each pool, when it resets, and when a pool is exhausted.
 */
import type { Pool } from "../gh/api-pool.types.ts";
import { REPO } from "../project/project-identity.ts";
import type { RowsRun } from "../plugins/contracts/code-host-rows.ts";
import { rows } from "../plugins/rows.ts";

/**
 * The API budget this table is spending, and what is left, read from the response headers. `gh api rate_limit` reports zero used for these tokens, and core and GraphQL are separate pools, both shared across every session of the same user, so a table reading one pool reports a healthy budget during an outage of the other.
 * The figure that matters is whether the budget falls while this session is idle: a shared window does, and a private one does not.
 * `run` is required, because a defaulted one would make two live `gh` calls each time the table is drawn, spending the pools this line reports.
 * @param given the options
 * @param given.run returns a `gh ... -i` call's raw output, and throws with the response on `error.stdout` when gh exits non-zero, as `execFileSync` does
 */
export function apiBudget({ run }: { run?: RowsRun; } = {}): { core: Pool | null; graphql: Pool | null; } | null {
  if (typeof run !== "function") {
    throw new Error("apiBudget: no run given -- it is required, because a defaulted one is two live gh calls "
      + "(#1405: render() reached them on every run of queue-table.test.ts, 24 calls a run).");
  }
  return rows().apiBudgetOf({ repo: REPO, run });
}

/**
 * How the budget line reads. A remaining count with no window is not a measurement, so the reset is always beside it.
 * Every number carries its word, and a bare fraction is banned: `4961/5000` reads as a budget spent when it is remaining.
 * Exhaustion is its own line, because graphql at 0 takes out most of this table while core still reads healthy.
 * The pool reader lives in `api-pool.ts`, so `work-gate.ts` can share it without importing this file.
 * @param budget the API budget with its `core` and `graphql` pools, or null when it could not be read
 * @param spent how many `gh` calls this table itself made
 * @returns the budget's lines, joined with newlines
 */
export function renderBudget(budget: { core: Pool | null; graphql: Pool | null; } | null, spent: number): string {
  if (budget === null) return `   api budget: could not read either pool (this table spent ${spent} call(s))`;
  const lines = [`   api budget: ${poolText("core", budget.core)}   ${poolText("graphql", budget.graphql)}`
    + `   this table spent ${spent}`];
  const pools: [string, Pool | null][] = [["core", budget.core], ["graphql", budget.graphql]];
  for (const [name, pool] of pools) {
    if (pool !== null) lines.push(...poolWarnings(name, pool));
  }
  return lines.join("\n");
}

function poolText(name: string, pool: Pool | null): string {
  if (pool === null) return `${name} UNREADABLE`;
  return `${name} ${pool.used} used, ${pool.remaining} remaining of ${pool.limit}`
    + (pool.resetInMinutes === null ? "" : ` (resets in ${pool.resetInMinutes}m)`);
}

function poolWarnings(name: string, pool: Pool): string[] {
  if (pool.remaining === 0) {
    return [`   ^ ${name.toUpperCase()} IS EXHAUSTED. `
      + (name === "graphql" ? "`gh pr list`/`gh issue list`/`gh pr view` all fail until it resets."
        : "`gh api` calls all fail until it resets.")
      + " The pool is SHARED across every session on this account."];
  }
  if (pool.remaining < pool.limit / 10) {
    return [`   ^ ${name} under 10% -- read state once per action, and let git answer what git can.`];
  }
  return [];
}
