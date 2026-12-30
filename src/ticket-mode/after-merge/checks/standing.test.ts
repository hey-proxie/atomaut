// @ts-check
import assert from "node:assert/strict";
import { test } from "node:test";

import { DAY,fileOf, record } from "./records.test.support.ts";
import { ageOf, isOrgCheck, isUnmigrated, ORG_STALE_MS, orgCounts, staleOrgChecks } from "./standing.ts";

test("A11-277: a row's age is in its largest whole unit", () => {
  assert.equal(ageOf(0, 12 * 60_000), "12 min");
  assert.equal(ageOf(0, 5 * 60 * 60_000 + 59 * 60_000), "5 h");
  assert.equal(ageOf(0, 3 * DAY + 1), "3 d");
  assert.equal(ageOf(10, 0), "0 min", "a clock behind the listing reads no age");
});

test("A11-302: a check is the org's unless it waits on the person for an item of the escalation list", () => {
  assert.deepEqual([
    record("A11-1#1"), record("A11-1#2", { runner: "board" }), record("A11-1#3", { runner: "person", escalation: "legal" }), record("A11-1#4", { runner: "person" }),
    record("A11-1#5", { runner: "person", escalation: "lunch" }), record("A11-1#6", { runner: "session" }),
  ].map(isOrgCheck), [true, true, false, true, true, true]);
});

test("A11-302: the migration is owed by an open check on the retired session runner, or a person's on no item of the list, and not by one it already rewrote", () => {
  assert.deepEqual([
    record("A11-1#1", { runner: "session" }), record("A11-1#2", { runner: "person" }), record("A11-1#3", { runner: "person", escalation: "outward" }), record("A11-1#4"),
    record("A11-1#5", { runner: "session", state: "passed" }), record("A11-1#6", { runner: "session", migrated: { from: "session", at: 5 } }),
  ].map(isUnmigrated), [true, true, false, false, false, false]);
});

test("A11-302: the pool bar counts the open org checks older than three days, not those inside their watched window or waiting on the person", () => {
  const now = 10 * DAY;
  const window = { spec: { kind: "run-log" as const, event: "finished" as const, pass: "absent" as const, windowMs: 7 * DAY }, from: 0, began: 8 * DAY };
  const file = fileOf(
    record("A11-1#1", { listedAt: now - 3 * DAY - 1 }), record("A11-1#2", { listedAt: now - 3 * DAY }), record("A11-1#3", { runner: "session", listedAt: 0 }),
    record("A11-1#4", { runner: "board", observe: window, listedAt: 0 }), record("A11-1#5", { runner: "person", escalation: "legal", listedAt: 0 }),
    record("A11-1#6", { listedAt: 0, state: "passed" }), record("A11-1#7", { listedAt: 0, migrated: { from: "session", at: now - DAY } }),
  );
  assert.deepEqual(staleOrgChecks(file, now).map(({ id }) => id), ["A11-1#1", "A11-1#3"], "older than three days; a window not closed, the person's, a closed one and a freshly migrated one are not counted");
  assert.deepEqual(orgCounts(file, now), { open: 5, stale: 2 });
  assert.equal(ORG_STALE_MS, 3 * DAY);
  assert.deepEqual(staleOrgChecks(file, now + 6 * DAY).map(({ id }) => id), ["A11-1#1", "A11-1#2", "A11-1#3", "A11-1#4", "A11-1#7"], "a window that has closed counts again");
});

test("A11-361: the pool bar does not count an agent check scheduled for a due time that has not come, nor one parked on a capability whose ticket is filed", () => {
  const now = 10 * DAY;
  const file = fileOf(
    record("A11-1#1", { listedAt: 0, dueAt: now + DAY }), record("A11-1#2", { listedAt: 0, needs: { capability: "board-key", why: "x", request: "f1" } }),
    record("A11-1#3", { listedAt: 0, needs: { capability: "board-key", why: "x" } }), record("A11-1#4", { listedAt: 0, dueAt: now - 1 }),
  );
  assert.deepEqual(staleOrgChecks(file, now).map(({ id }) => id), ["A11-1#3", "A11-1#4"], "scheduled and parked-with-a-ticket are waiting; unfiled and past due are stale");
});

test("HEY-470: a check waiting on its work ticket is not counted stale; one with no ticket asked for, or given back after it, is", () => {
  const work = { title: "Record it", from: "plan" as const };
  const file = fileOf(
    record("A11-1#1", { listedAt: 0, runner: "ticket", work: { ...work, request: "f1" } }), record("A11-1#2", { listedAt: 0, runner: "ticket", work }),
    record("A11-1#3", { listedAt: 0, runner: "agent", work: { ...work, request: "f1", doneBy: "HEY-9" } }),
  );
  assert.deepEqual(staleOrgChecks(file, 10 * DAY).map(({ id }) => id), ["A11-1#2", "A11-1#3"]);
});
