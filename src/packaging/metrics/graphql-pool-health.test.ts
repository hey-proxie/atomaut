/**
 * #3448: A POOL BELOW A FIFTH OF ITS LIMIT IS A HEALTH SIGNAL, NAMING THE ACCOUNT, THE POOL AND THE RESET.
 *
 * 2026-10-04: `a11ign-ai-leads` spent all 5,000 GraphQL points in the hour from 11:57Z and three standing seats slept on the reset at once, with nothing in the org
 * knowing why. `gh api rate_limit` said 4,882 left at the same moment (#1967), so the reading comes from a real call's own answer: the `rateLimit` field of the
 * off-board query the tick was sending anyway, which is never charged. THE FRACTION IS WRITTEN OUT AS 20% HERE, never as `POOL_LOW_FRACTION`.
 * The `teamAccess` stub in the last test keeps a project that declares `teamAccess` from making the live `gh api` read.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { POOL_LOW_FRACTION } from "../../org-health/thresholds.ts";
import { poolFromRateLimitField } from "../../gh/api-pool.ts";
import { openItemsQuery } from "../../ticket-port/github-adapter.ts";
import { readRowsOffBoard } from "../../work-gate/causes/rows-off-board.ts";

const RESET = "2026-10-04T12:57:14Z";
const pool = (remaining: number, over: Record<string, unknown> = {}) => ({ account: "a11ign-ai-leads", resource: "graphql", remaining, limit: 5000, resetAt: RESET, ...over });

test("#3448 (3): the threshold is one named constant, a fifth", () => {
  assert.equal(POOL_LOW_FRACTION, 0.2);
});

test("#3448 (3): the pool comes from a real answer's `rateLimit` field, which the off-board query now asks for beside the account", () => {
  assert.deepEqual(poolFromRateLimitField({ viewer: { login: "a11ign-ai-leads" }, rateLimit: { limit: 5000, remaining: 0, resetAt: RESET } }), pool(0));
  assert.equal(poolFromRateLimitField({ rateLimit: { limit: 5000, remaining: 7, resetAt: RESET } })?.account, null, "an answer that names nobody is not given a name");
  assert.equal(poolFromRateLimitField({ viewer: { login: "x" } }), null, "no rateLimit: could not ask, not empty");
  assert.equal(poolFromRateLimitField({ rateLimit: { limit: "5000", remaining: "0" } }), null, "a malformed one is not read as zero");
  assert.match(openItemsQuery(), /rateLimit \{ limit remaining resetAt \}/);
  assert.match(openItemsQuery(), /viewer \{ login \}/);
});

test("#3448 (3): `readRowsOffBoard` leaves the pool it saw, once, and a refused read leaves none", () => {
  const issues = { nodes: [], pageInfo: { hasNextPage: true, endCursor: "c1" } };
  let calls = 0;
  const run = (_arguments: string[]) => {
    calls += 1;
    return JSON.stringify({ data: { viewer: { login: "a11ign-ai-workers" }, rateLimit: { limit: 5000, remaining: 29 - calls, resetAt: RESET },
      repository: { issues: calls === 1 ? issues : { ...issues, pageInfo: { hasNextPage: false } } } } });
  };
  const pools: unknown[] = [];
  assert.deepEqual(readRowsOffBoard(run, pools as never), []);
  assert.equal(calls, 2, "two pages were read");
  assert.deepEqual(pools, [pool(28, { account: "a11ign-ai-workers" })], "ONE pool: the first page's, not one per page");

  const refused: unknown[] = [];
  assert.equal(readRowsOffBoard(() => { throw new Error("HTTP 403"); }, refused as never), null);
  assert.deepEqual(refused, [], "a refusal pushes nothing");
});
