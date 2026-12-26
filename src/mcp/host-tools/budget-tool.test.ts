// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the board is a fake in memory
/** HEY-143: the `budget` tool answers what the host has free, why, and who holds the rest; `detail: true` the whole record */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { BudgetView } from "../../ticket-mode/board-routes/budget-route.types.ts";
import { budgetTools } from "./budget-tool.ts";
import { fakeBoard } from "../board/fake-board.test.support.ts";

const GB = 1024 ** 3;
const VIEW: BudgetView = {
  budget: { jobs: 3, memoryBytes: 6.25 * GB, state: "busy", reason: "busy (load): a fair share of what is free, among 3" },
  runs: 2,
  leases: [
    { id: "a", unit: "agent-org-run-HEY_1", name: "suite", jobs: 4, memoryBytes: 2 * GB, at: 0 },
    { id: "b", unit: null, name: "build", jobs: 1, memoryBytes: GB, at: 0 },
  ],
};

/** The first line of the answer with `runs` live runs that hold `runCores`. */
async function headWith(runs: number, runCores: number): Promise<string> {
  const { text } = await call({}, { ...VIEW, runs, runCores });
  return text.split("\n", 1)[0]!;
}

async function call(toolArguments: Record<string, unknown>, view: BudgetView = VIEW) {
  const board = fakeBoard({ "GET /api/budget": view });
  const [tool] = budgetTools({ board });
  return { ...(await tool!.call(toolArguments)), calls: board.calls };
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
  const { text } = await call({ detail: true });
  assert.deepEqual(JSON.parse(text), VIEW);
});

test("HEY-291: a lease that holds far less than it could says how long it was held and what it could hold", async () => {
  const lease = { id: "c", unit: "agent-org-run-A11_869", name: "replay", jobs: 3, memoryBytes: 2.1 * GB, at: 0, heldMinutes: 46, couldHold: 9 };
  const { text } = await call({}, { ...VIEW, leases: [lease] });
  assert.equal(text.split("\n", 3)[2], "replay (agent-org-run-A11_869): 3 jobs, 2.1 GB; held 46 min, could hold 9");
});

test("HEY-306: the asks that wait are listed after the leases, or after `no leases`, and detail: true has their record", async () => {
  const waiting = [
    { name: "replay", unit: "agent-org-run-A11_865", jobs: 6, least: 3, since: 0, waitedMs: 30 * 60_000, reason: "waits for CPU: asks for 6 jobs, 2 free", freeJobs: 2, reserved: true as const },
    { name: "ingest", unit: null, memoryBytes: 6 * GB, since: 0, waitedMs: 59_000, reason: "waits for memory: needs about 6.0 GB, 1.0 GB free" },
    { name: "build", unit: null, service: "x.service", since: 0, waitedMs: 0, reason: "waits while the host is under pressure (io)" },
  ];
  const lines = [
    "waiting: replay (agent-org-run-A11_865) asked for 6 jobs 30 min ago: 2 free, 3 would do; cores are kept for it",
    "waiting: ingest (a person's shell) asked for 6.0 GB 0 min ago: waits for memory: needs about 6.0 GB, 1.0 GB free",
    "waiting: build (x.service) asked for what is free 0 min ago: waits while the host is under pressure (io)",
  ];
  const view = { ...VIEW, leases: [], waiting };
  const concise = await call({}, view);
  assert.deepEqual(concise.text.split("\n").slice(2), ["no leases", ...lines]);
  const withLeases = await call({}, { ...VIEW, waiting });
  assert.deepEqual(withLeases.text.split("\n").slice(4), lines);
  const detail = await call({ detail: true }, view);
  assert.deepEqual(JSON.parse(detail.text).waiting, waiting);
});

test("HEY-446: the answer says the cores the live runs hold together", async () => {
  assert.equal(await headWith(5, 1), "jobs=3 memory=6.3 GB state=busy; 5 live runs hold 1 core");
  assert.equal(await headWith(1, 2), "jobs=3 memory=6.3 GB state=busy; 1 live run holds 2 cores");
  assert.equal(await headWith(0, 0), "jobs=3 memory=6.3 GB state=busy; 0 live runs");
});
