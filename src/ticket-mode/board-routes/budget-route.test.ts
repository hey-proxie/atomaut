// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the route is pure
/** HEY-143: `GET /api/budget` answers the budget, its state and the leases, and nothing else does */
import assert from "node:assert/strict";
import { test } from "node:test";
import { budgetRoute } from "./budget-route.ts";
import type { BudgetView } from "./budget-route.types.ts";

const VIEW: BudgetView = { budget: { jobs: 3, memoryBytes: 1, state: "busy", reason: "why" }, runs: 2, leases: [{ id: "a", unit: null, name: "suite", jobs: 1, memoryBytes: 1, at: 0 }] };

test("HEY-143: GET /api/budget answers the view", () => {
  assert.deepEqual(budgetRoute(() => VIEW, "GET", "/api/budget"), [200, VIEW]);
});

test("HEY-143: another method or path, or a board with no jobserver, is not this route's", () => {
  assert.equal(budgetRoute(() => VIEW, "POST", "/api/budget"), undefined);
  assert.equal(budgetRoute(() => VIEW, "GET", "/api/budgets"), undefined);
  assert.equal(budgetRoute(undefined, "GET", "/api/budget"), undefined);
});
