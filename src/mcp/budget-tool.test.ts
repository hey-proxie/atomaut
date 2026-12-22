// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the board is a fake in memory
/** HEY-143: the `budget` tool answers what the host has free, why, and who holds the rest; `detail: true` the whole record */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { BudgetView } from "../ticket-mode/budget-route.ts";
import { budgetTools } from "./budget-tool.ts";
import { fakeBoard } from "./fake-board.test.support.ts";

const GB = 1024 ** 3;
const VIEW: BudgetView = {
  budget: { jobs: 3, memoryBytes: 6.25 * GB, state: "busy", reason: "busy (load): a fair share of what is free, among 3" },
  runs: 2,
  leases: [
    { id: "a", unit: "agent-org-run-HEY_1", name: "suite", jobs: 4, memoryBytes: 2 * GB, at: 0 },
    { id: "b", unit: null, name: "build", jobs: 1, memoryBytes: GB, at: 0 },
  ],
};

async function call(args: Record<string, unknown>, view: BudgetView = VIEW) {
  const board = fakeBoard({ "GET /api/budget": view });
  const [tool] = budgetTools({ board });
  return { ...(await tool!.call(args)), calls: board.calls };
}

test("HEY-143: the concise answer is the budget, why, and each lease", async () => {
  const { text, calls } = await call({});
  assert.equal(text, [
    "jobs=3 memory=6.3 GB state=busy; 2 live runs",
    "busy (load): a fair share of what is free, among 3",
    "suite (agent-org-run-HEY_1): 4 jobs, 2.0 GB",
    "build (a person's shell): 1 job, 1.0 GB",
  ].join("\n"));
  assert.deepEqual(calls, [{ method: "GET", path: "/api/budget" }]);
});

test("HEY-143: no leases is said, and a host that cannot be read is unread", async () => {
  const { text } = await call({}, { budget: { jobs: 8, memoryBytes: GB, state: null, reason: "local" }, runs: 1, leases: [] });
  assert.equal(text, "jobs=8 memory=1.0 GB state=unread; 1 live run\nlocal\nno leases");
});

test("HEY-143: detail: true answers the record as JSON", async () => {
  assert.deepEqual(JSON.parse((await call({ detail: true })).text), VIEW);
});

test("HEY-291: a lease that holds far less than it could says how long it was held and what it could hold", async () => {
  const lease = { id: "c", unit: "agent-org-run-A11_869", name: "replay", jobs: 3, memoryBytes: 2.1 * GB, at: 0, heldMinutes: 46, couldHold: 9 };
  const { text } = await call({}, { ...VIEW, leases: [lease] });
  assert.equal(text.split("\n")[2], "replay (agent-org-run-A11_869): 3 jobs, 2.1 GB; held 46 min, could hold 9");
});
