import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { BranchCiRun } from "../../plugins/contracts/code-host.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { enqueue, find } from "../queue/queue-entries-and-outcomes.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { recordAdvisory, recordRuns } from "./store.ts";
import { ciSinceOf, ciViewOf } from "./view.ts";

const ticket = (key: string) => ({ key, title: key, description: "", url: `https://linear.app/x/${key}`, branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "NBF", project: null, priority: 0 }) as Ticket;
const job = (labels: string[], minutes: number) => ({ labels, startedAt: "2026-10-25T10:00:00Z", completedAt: new Date(Date.parse("2026-10-25T10:00:00Z") + minutes * 60_000).toISOString() });
const run = (id: number, createdAt: string, jobs: BranchCiRun["jobs"]): BranchCiRun => ({ id, headSha: `head-${id}`, createdAt, status: "completed", jobs });
const SINCE = Date.parse("2026-10-25T11:00:00Z");

const queue = recordRuns(enqueue(emptyQueue(3), [ticket("NBF-1")], { choice: { model: "sonnet", effort: "high" }, now: 0 }), "NBF-1", { read: [run(1, "2026-10-25T09:00:00Z", [job(["macos-14"], 2)]), run(2, "2026-10-25T11:30:00Z", [job(["ubuntu-latest"], 4)])], now: 1 });

test("A11-261: the run's figures count from its first start and the ticket's count every push, against the budget", () => {
  const entry = { ...present(find(queue, "NBF-1"), "the queue entry of NBF-1"), ciSince: SINCE };
  assert.deepEqual(ciViewOf(queue, entry, 300), { run: { pushes: 1, jobs: 1, weighted: 4 }, ticket: { pushes: 2, jobs: 2, weighted: 24 }, budget: 300, state: "ok" });
  assert.deepEqual([ciViewOf(queue, entry, 20)?.state, ciViewOf(queue, entry, 12)?.state, ciViewOf(queue, entry, 0)?.state], ["over", "held", "ok"], "24 against 20, against 12, and against none");
});

test("A11-261: a ticket the board has read no workflow run of has no figures", () => {
  const queueEntry = present(find(queue, "NBF-1"), "the queue entry of NBF-1");
  assert.equal(ciViewOf(emptyQueue(3), { ...queueEntry }, 300), undefined);
});

test("A11-261: a run that started before the board recorded its first start is counted from its latest start", () => {
  const entry = present(find(queue, "NBF-1"), "the queue entry of NBF-1");
  assert.equal(ciSinceOf({ ...entry, ciSince: undefined, startedAt: 7 }), 7);
  assert.equal(ciSinceOf({ ...entry, ciSince: 3, startedAt: 7 }), 3);
  assert.equal(ciSinceOf({ ...entry, ciSince: undefined, startedAt: undefined }), Infinity, "a run that has not started counts nothing as its own yet");
  assert.deepEqual(ciViewOf(queue, { ...entry, ciSince: undefined, startedAt: undefined }, 300)?.run, { pushes: 0, jobs: 0, weighted: 0 });
});

test("HEY-122: an advisory ticket past twice its budget shows over, not held", () => {
  const entry = present(find(queue, "NBF-1"), "the queue entry of NBF-1");
  const advisory = recordAdvisory(queue, "NBF-1", { advisory: true });
  assert.deepEqual([ciViewOf(advisory, entry, 12)?.state, ciViewOf(advisory, entry, 20)?.state, ciViewOf(advisory, entry, 300)?.state], ["over", "over", "ok"]);
  assert.equal(ciViewOf(recordAdvisory(advisory, "NBF-1", { advisory: false }), entry, 12)?.state, "held");
});
