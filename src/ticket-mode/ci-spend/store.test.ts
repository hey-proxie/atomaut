import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { BranchCiRun } from "../../plugins/contracts/code-host.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { enqueue, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { emptyQueue, loadQueue, saveQueue } from "../queue-store/queue.ts";
import { GONE_TICKETS_MAX, mergedRuns, recordBudgetStep, recordClosedRead, recordRuns, runsOf, settledAttempts } from "./store.ts";

const ticket = (key: string) => ({ key, title: key, description: "", url: `https://linear.app/x/${key}`, branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "NBF", project: null, priority: 0 }) as Ticket;
const job = { labels: ["ubuntu-latest"], startedAt: "2026-10-25T10:00:00Z", completedAt: "2026-10-25T10:01:00Z" };
const run = (id: number, status: BranchCiRun["status"], jobs: BranchCiRun["jobs"] = [job]): BranchCiRun => ({ id, headSha: `sha-${id}`, createdAt: "2026-10-25T10:00:00Z", status, jobs });
const attempt = (of: BranchCiRun, number: number): BranchCiRun => ({ ...of, attempt: number });
const queued = (...keys: string[]) => enqueue(emptyQueue(3), keys.map(ticket), { choice: { model: "sonnet", effort: "high" }, now: 0 });

test("A11-261: runs read are recorded by ticket, and only a completed run is settled", () => {
  const queue = recordRuns(queued("NBF-1"), "NBF-1", { read: [run(2, "in_progress"), run(1, "completed")], now: 10 });
  assert.deepEqual(runsOf(queue, "NBF-1").map(({ id }) => id).toSorted((a, b) => a - b), [1, 2]);
  assert.deepEqual([...settledAttempts(queue, "NBF-1")], [[1, 1]], "a completed run with no attempt is held at attempt 1");
  assert.deepEqual([...settledAttempts(queue, "NBF-2")], [], "a ticket nothing was read for has none");
  assert.deepEqual(runsOf(queue, "NBF-2"), []);
});

test("A11-261: a run read as settled (no jobs) keeps the jobs the board holds; one read with jobs replaces what it held", () => {
  const held = { 1: run(1, "completed"), 2: run(2, "in_progress", []) };
  const merged = mergedRuns(held, [run(1, "completed", []), run(2, "completed", [job, job])]);
  assert.equal(merged[1].jobs.length, 1, "the settled run's jobs are kept");
  assert.equal(merged[2].jobs.length, 2, "the run that finished since is read afresh");
});

test("A11-261: a settled run that is running again (a re-run) keeps its old jobs but is no longer settled, so its new attempt is read next time", () => {
  const queue = recordRuns(recordRuns(queued("NBF-1"), "NBF-1", { read: [run(1, "completed")], now: 10 }), "NBF-1", { read: [run(1, "in_progress", [])], now: 20 });
  assert.equal(runsOf(queue, "NBF-1")[0].jobs.length, 1);
  assert.equal(runsOf(queue, "NBF-1")[0].status, "in_progress");
  assert.deepEqual([...settledAttempts(queue, "NBF-1")], []);
});

test("HEY-198: a completed run is settled at the attempt held, and a newer attempt read with its jobs replaces what was held", () => {
  const first = recordRuns(queued("NBF-1"), "NBF-1", { read: [attempt(run(1, "completed"), 1)], now: 10 });
  assert.deepEqual([...settledAttempts(first, "NBF-1")], [[1, 1]]);
  const again = recordRuns(first, "NBF-1", { read: [attempt(run(1, "completed", [job, job]), 2)], now: 20 });
  assert.deepEqual([runsOf(again, "NBF-1")[0].jobs.length, runsOf(again, "NBF-1")[0].attempt], [2, 2], "replaced whole, not added to");
  assert.deepEqual([...settledAttempts(again, "NBF-1")], [[1, 2]]);
});

test("HEY-198: a newer attempt that lists no jobs is recorded, so it is not read again at every sweep", () => {
  const first = recordRuns(queued("NBF-1"), "NBF-1", { read: [attempt(run(1, "completed", []), 1)], now: 10 });
  const again = recordRuns(first, "NBF-1", { read: [attempt(run(1, "completed", []), 2)], now: 20 });
  assert.deepEqual([...settledAttempts(again, "NBF-1")], [[1, 2]]);
});

test("A11-261: a run the read no longer lists stays: the ticket's total never falls because the host's list was cut", () => {
  const queue = recordRuns(recordRuns(queued("NBF-1"), "NBF-1", { read: [run(1, "completed"), run(2, "completed")], now: 10 }), "NBF-1", { read: [run(2, "completed", [])], now: 20 });
  assert.deepEqual(runsOf(queue, "NBF-1").map(({ id }) => id).toSorted((a, b) => a - b), [1, 2]);
});

test("A11-261: the warning and the hold are recorded on the ticket; the warning is kept when the hold is recorded after it", () => {
  const read = recordRuns(queued("NBF-1"), "NBF-1", { read: [run(1, "completed")], now: 10 });
  const warned = recordBudgetStep(read, "NBF-1", { warned: 310 });
  assert.deepEqual([present(warned.ciSpend, "the CI spend record after the warning")["NBF-1"].warned, present(warned.ciSpend, "the CI spend record after the warning")["NBF-1"].held], [310, undefined]);
  const held = recordBudgetStep(warned, "NBF-1", { warned: 640, held: 2 });
  assert.deepEqual([present(held.ciSpend, "the CI spend record after the hold")["NBF-1"].warned, present(held.ciSpend, "the CI spend record after the hold")["NBF-1"].held], [310, 2], "the first warning stands");
  assert.equal(recordBudgetStep(queued("NBF-1"), "NBF-1", { warned: 1 }).ciSpend, undefined, "a ticket nothing was read for records nothing");
});

test("A11-261: a ticket's record outlives its entry, and the records of tickets no longer on the queue are cut to the most recently read", () => {
  let queue = queued("NBF-1");
  queue = recordRuns(queue, "NBF-1", { read: [run(1, "completed")], now: 1 });
  const dismissed: Queue = { ...queue, entries: [] };
  assert.equal(runsOf(dismissed, "NBF-1").length, 1, "dismissing the entry keeps the ticket's CI");
  let gone: Queue = dismissed;
  for (let n = 0; n < GONE_TICKETS_MAX + 5; n++) gone = recordRuns(gone, `OLD-${n}`, { read: [run(n, "completed")], now: 100 + n });
  assert.equal(Object.keys(present(gone.ciSpend, "the CI spend records of the departed tickets")).length, GONE_TICKETS_MAX);
  assert.ok(!("NBF-1" in present(gone.ciSpend, "the CI spend records of the departed tickets")), "the least recently read is dropped");
  assert.ok(Object.hasOwn(present(gone.ciSpend, "the CI spend records of the departed tickets"), `OLD-${GONE_TICKETS_MAX + 4}`), "the most recent is kept");
  const onQueue = recordRuns(queued("NBF-1"), "NBF-1", { read: [run(1, "completed")], now: 1 });
  const oldTickets = Object.fromEntries(Array.from({ length: GONE_TICKETS_MAX + 5 }, (_, n) => [`OLD-${n}`, { runs: {}, readAt: n }]));
  const still = Object.keys(present(recordRuns({ ...onQueue, ciSpend: oldTickets }, "NBF-1", { read: [], now: 2 }).ciSpend, "the CI spend records after the old read"));
  assert.ok(still.includes("NBF-1"), "a ticket still on the queue is never cut");
});

test("A11-261: the record is saved with the queue and read back from it", () => {
  const path = join(temporaryDirectory("ci-store-"), "queue.json");
  const withRun = recordRuns(queued("NBF-1"), "NBF-1", { read: [run(1, "completed")], now: 10 });
  saveQueue(path, recordBudgetStep(withRun, "NBF-1", { warned: 5, held: 2 }));
  const loaded = loadQueue(path, 3);
  assert.deepEqual(runsOf(loaded, "NBF-1").map(({ id }) => id), [1]);
  assert.deepEqual([present(loaded.ciSpend, "the CI spend record of the loaded queue")["NBF-1"].warned, present(loaded.ciSpend, "the CI spend record of the loaded queue")["NBF-1"].held], [5, 2]);
});

test("HEY-122: the first full read is kept, and it, the last hold and the budget applied survive a save", () => {
  const partial = recordRuns(queued("NBF-1"), "NBF-1", { read: [run(1, "completed")], now: 10 });
  assert.equal(present(partial.ciSpend, "the CI spend record before the full read")["NBF-1"].historyReadAt, undefined);
  const full = recordRuns(partial, "NBF-1", { read: [], now: 20, fullSince: 15 });
  const again = recordRuns(full, "NBF-1", { read: [], now: 30, fullSince: 25 });
  assert.equal(present(again.ciSpend, "the CI spend record after the second read")["NBF-1"].historyReadAt, 15, "the first one stands");
  const path = join(temporaryDirectory("ci-store-"), "queue.json");
  saveQueue(path, { ...recordBudgetStep(again, "NBF-1", { held: 2, heldBudget: 300, heldAt: 40 }), ciBudget: 0 });
  const loaded = loadQueue(path, 3);
  const record = present(loaded.ciSpend, "the CI spend record of the loaded queue")["NBF-1"];
  assert.deepEqual([record.historyReadAt, record.held, record.heldBudget, record.heldAt, record.warned, loaded.ciBudget], [15, 2, 300, 40, undefined, 0]);
});

test("HEY-122: a gone ticket that ran nothing is dropped before an older one that holds runs", () => {
  let queue: Queue = { ...recordRuns(queued("NBF-1"), "NBF-1", { read: [run(1, "completed")], now: 1 }), entries: [] };
  for (let n = 0; n < GONE_TICKETS_MAX; n++) queue = recordRuns(queue, `EMPTY-${n}`, { read: [], now: 100 + n, fullSince: 100 + n });
  const ciSpend = present(queue.ciSpend, "the CI spend record of the queue");
  assert.ok("NBF-1" in ciSpend, "the ticket with a total is kept");
  assert.equal(Object.keys(ciSpend).length, GONE_TICKETS_MAX);
});

test("HEY-201: the closing read is recorded once, and only on a ticket the board holds", () => {
  const held = recordRuns(queued("NBF-1"), "NBF-1", { read: [run(1, "completed")], now: 10 });
  const closed = recordClosedRead(held, "NBF-1", 20);
  assert.equal(present(closed.ciSpend, "the CI spend record after the closing read")["NBF-1"].closedReadAt, 20);
  assert.equal(recordClosedRead(closed, "NBF-1", 30), closed, "the first one stands");
  assert.equal(recordClosedRead(held, "NBF-2", 20), held, "a ticket with no record is left as it was");
});
