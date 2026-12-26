/** What `gh-ledger-per-hour.test.ts` and `gh-ledger-per-hour.e2e.test.ts` both use. */


export const WORKERS = "a11ign-ai-workers";

/**
 * One ledger line as `plugins/github/wrapper/gh` writes it (nine fields); `cost` is the field a costed response fills.
 * @param time the UTC time the call was made, as the ledger writes it
 * @param opts the line's fields, all optional
 * @param opts.account the account the call was made under
 * @param opts.resource the pool the call spent from
 * @param opts.cost the points the response reported, empty when it reported none
 * @param opts.command the gh command the line records
 * @param opts.caller the process that made the call
 */
export const line = (time: string, { account = WORKERS, resource = "graphql", cost = "", command = "pr list", caller = "/usr/bin/node /x/src/work-gate.ts" } = {}) =>
  [time, account, resource, cost, "0", command, "-", caller, "-"].join("\t");
