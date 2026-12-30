/** The bulk read of the open issues' board membership. */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { NamedRefusal } from "../adapter.types.ts";
import { BOARD, githubTicketAdapter, SCOPE } from "./adapter.test.support.ts";
import { OPEN_ITEMS_QUERY } from "./open-items.ts";

const node = (number: number, projects: number[]) => ({ number, title: `row ${number}`, createdAt: "2026-09-26T08:00:00Z", projectItems: { totalCount: projects.length, nodes: projects.map((n) => ({ project: { number: n } })) } });

const page = (body: unknown) => () => JSON.stringify(body);

test("#484 adapter: readOpenItems is ONE call for fewer than a page of rows, with the adapter's query, and the budget the answer named reaches the caller", () => {
  const calls: string[][] = [];
  const run = (arguments_: string[]) => {
    calls.push(arguments_);
    return JSON.stringify({ data: { rateLimit: { limit: 5000, remaining: 4000, resetAt: "2026-10-10T13:00:00Z" }, viewer: { login: "a11ign-ai-leads" },
      repository: { issues: { nodes: [node(1, [BOARD]), node(2, [])], pageInfo: { hasNextPage: false, endCursor: null } } } } });
  };
  const budgets: unknown[] = [];
  const items = githubTicketAdapter({ run, scope: SCOPE }).readOpenItems({ onBudget: (budget) => { budgets.push(budget); } });
  assert.deepEqual(items?.map(({ ref, onBoard }) => [ref.id, onBoard]), [[1, true], [2, false]]);
  assert.equal(calls.length, 1, "one call for fewer than a page of rows");
  assert.ok(calls[0].includes(`query=${OPEN_ITEMS_QUERY}`), "the query is the adapter's");
  assert.equal(budgets.length, 1, "the budget the answer named reached the caller");
});

test("#484 adapter: readOpenItems is `null` for a refused read, an answer with errors, a malformed page and a list still paging at the cap", () => {
  const nodes = [{ number: 1, title: "row 1", createdAt: "2026-09-26T08:00:00Z", projectItems: { totalCount: 0, nodes: [] } }];
  const rateLimit = { limit: 5000, remaining: 4000, resetAt: "2026-10-10T13:00:00Z" };
  const budgets: unknown[] = [];
  const refusals: NamedRefusal[] = [
    ["a refused call", () => { throw new Error("HTTP 403"); }],
    ["errors beside data", page({ errors: [{ message: "x" }], data: { rateLimit, repository: { issues: { nodes, pageInfo: { hasNextPage: false } } } } })],
    ["a page with no node list", page({ data: { rateLimit, repository: { issues: {} } } })],
    ["output that is not JSON", () => "not json"],
    ["a list still paging at the cap", page({ data: { rateLimit, repository: { issues: { nodes, pageInfo: { hasNextPage: true, endCursor: "c" } } } } })],
  ];
  for (const [name, run] of refusals) {
    const adapter = githubTicketAdapter({ run, scope: SCOPE });
    assert.equal(adapter.readOpenItems({ onBudget: (b) => { budgets.push(b); } }), null, `${name} is "could not ask", never an empty board`);
  }
  assert.equal(budgets.length, 1, "only the capped list had answered a first page, so only it told the tick a budget");
  const clean = githubTicketAdapter({ run: page({ data: { rateLimit, repository: { issues: { nodes: [], pageInfo: { hasNextPage: false } } } } }), scope: SCOPE });
  assert.deepEqual(clean.readOpenItems(), [], "an answer that really is empty is an empty list, which is not `null`");
});
