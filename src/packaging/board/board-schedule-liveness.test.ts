// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: REPO
/**
 * `board-schedule-liveness.ts`'s comment/summary inference (`livenessVerdict`, tested in
 * `board-liveness.test.ts`) is BLIND to a workflow that has never fired and is still young -- #272,
 * measured live: `board-report.yml` had zero scheduled runs the day after it was added, and the
 * inference's trailing `STALE_AFTER_DAYS` window had nothing to read yet, so it reported ALIVE.
 *
 * `scheduleNeverFired` asks GitHub directly instead of inferring from editions -- has the SCHEDULE TRIGGER
 * ever fired, independent of what any run then did. These tests drive it with synthetic inputs, the same
 * discipline `board-liveness.test.ts`'s own header states: the state this checks for is indistinguishable
 * from "everything is fine, nothing happening", so the verdict must be provable without a network or a
 * clock.
 * A failed lookup stays null, because `true` would report a network blip as a dead schedule and `false` would report a dead schedule as healthy.
 * The declaration above holds because this file calls only `scheduleNeverFired`, which takes every input injected, so `REPO` is reached only through the import closure.
 * A consumer assertion must not carry that declaration, because it would make a consumer test a unit test wearing its name.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { scheduleNeverFired } from "../../board/board-schedule-liveness.ts";

const NOW = new Date("2026-09-08T08:00:00Z");
const CREATED_YESTERDAY = "2026-09-06T16:23:01.000+01:00";

test("a workflow that HAS fired on schedule at least once reads false, whatever else its history holds", () => {
  const events = ["workflow_dispatch", "schedule", "workflow_dispatch"];
  assert.equal(scheduleNeverFired({ events, createdAt: CREATED_YESTERDAY, now: NOW }), false);
});

test("TRUE: old enough (past the grace period) and zero schedule events anywhere in its history", () => {
  const events = ["workflow_dispatch", "workflow_dispatch"];
  assert.equal(scheduleNeverFired({ events, createdAt: CREATED_YESTERDAY, now: NOW }), true);
});

test("NULL: too new to judge yet, even with zero schedule events -- both daily windows deserve a fair chance", () => {
  const createdOneHourAgo = new Date(NOW.getTime() - 60 * 60 * 1000).toISOString();
  assert.equal(scheduleNeverFired({ events: [], createdAt: createdOneHourAgo, now: NOW }), null,
    "an hour old having no scheduled run yet is not evidence of anything -- it has not reached its first window");
});

test("TRUE: exactly at the grace boundary already counts as old enough -- the boundary is inclusive", () => {
  const exactlyGraceHoursAgo = new Date(NOW.getTime() - 36 * 60 * 60 * 1000).toISOString();
  assert.equal(scheduleNeverFired({ events: [], createdAt: exactlyGraceHoursAgo, now: NOW }), true);
});

test("NULL: one millisecond short of the boundary is still too new", () => {
  const justShortOfGrace = new Date(NOW.getTime() - (36 * 60 * 60 * 1000 - 1)).toISOString();
  assert.equal(scheduleNeverFired({ events: [], createdAt: justShortOfGrace, now: NOW }), null);
});

test("MUTATION target: a lookup failure (either side null) is NULL, never coerced to true or false", () => {
  assert.equal(scheduleNeverFired({ events: null, createdAt: CREATED_YESTERDAY, now: NOW }), null);
  assert.equal(scheduleNeverFired({ events: ["workflow_dispatch"], createdAt: null, now: NOW }), null);
  assert.equal(scheduleNeverFired({ events: null, createdAt: null, now: NOW }), null);
});

test("a genuinely empty run history (workflow never invoked by ANY trigger) is treated the same as no schedule events", () => {
  const justPastGrace = new Date(NOW.getTime() - (36 * 60 * 60 * 1000 + 1)).toISOString();
  assert.equal(scheduleNeverFired({ events: [], createdAt: justPastGrace, now: NOW }), true);
});

test("a custom graceHours is honoured, for a caller that wants a tighter or looser bootstrap window", () => {
  const twoHoursAgo = new Date(NOW.getTime() - 2 * 60 * 60 * 1000).toISOString();
  assert.equal(scheduleNeverFired({ events: [], createdAt: twoHoursAgo, now: NOW, graceHours: 1 }), true,
    "with a 1-hour grace, 2 hours old with zero schedule events is already a finding");
  assert.equal(scheduleNeverFired({ events: [], createdAt: twoHoursAgo, now: NOW, graceHours: 3 }), null,
    "with a 3-hour grace, the same age is still too new to judge");
});

test("#1263: a GHOST scheduled run does NOT count as the schedule having fired", () => {
  const events = [{ event: "workflow_dispatch", status: "completed", conclusion: "success" },
    { event: "schedule", status: "queued", conclusion: null }];
  assert.equal(scheduleNeverFired({ events, createdAt: CREATED_YESTERDAY, now: NOW }), true,
    "a run that never ran is not evidence the schedule fired");
});

test("#1263 POSITIVE CONTROL: a COMPLETED scheduled run still counts", () => {
  const events = [{ event: "workflow_dispatch", status: "completed", conclusion: "success" },
    { event: "schedule", status: "completed", conclusion: "success" }];
  assert.equal(scheduleNeverFired({ events, createdAt: CREATED_YESTERDAY, now: NOW }), false);
});

test("#1263: a completed scheduled run that FAILED still counts as fired -- the question is whether the "
  + "schedule RUNS, not whether the workflow passed", () => {
  const events = [{ event: "schedule", status: "completed", conclusion: "failure" }];
  assert.equal(scheduleNeverFired({ events, createdAt: CREATED_YESTERDAY, now: NOW }), false);
});

test("#1263: the legacy string shape is still read as completed, so it cannot become a false alarm", () => {
  assert.equal(scheduleNeverFired({ events: ["schedule"], createdAt: CREATED_YESTERDAY, now: NOW }), false);
});
