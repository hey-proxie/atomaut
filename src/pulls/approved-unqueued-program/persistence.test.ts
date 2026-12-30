/** Tests of `persistence.ts`. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { REPO } from "./approved-unqueued.test.support.ts";
import { APPROVED_UNQUEUED_KIND, incidentEvents, streakEnding } from "./persistence.ts";

const counts = (entries: [string, number | null][]) => new Map(entries);

test("a count above 0 on two consecutive days files one incident citing both days; a count of 0 between them resets it", () => {
  const events = incidentEvents({ day: "2026-10-11", counts: counts([["2026-10-10", 2], ["2026-10-11", 1]]), repo: REPO });
  assert.equal(events.length, 1);
  assert.equal(events[0].classKey, APPROVED_UNQUEUED_KIND);
  assert.match(events[0].ref, /2026-10-10=2/);
  assert.match(events[0].ref, /2026-10-11=1/);
  assert.deepEqual(incidentEvents({ day: "2026-10-12", counts: counts([["2026-10-10", 2], ["2026-10-11", 0], ["2026-10-12", 1]]), repo: REPO }), []);
  assert.deepEqual(incidentEvents({ day: "2026-10-11", counts: counts([["2026-10-10", 0], ["2026-10-11", 1]]), repo: REPO }), []);
});

test("a third day of the same wait is not a second incident; a gap, or an unread day, is not a streak", () => {
  const three = counts([["2026-10-09", 1], ["2026-10-10", 1], ["2026-10-11", 1]]);
  assert.equal(streakEnding("2026-10-11", three), 3);
  assert.deepEqual(incidentEvents({ day: "2026-10-11", counts: three, repo: REPO }), []);
  assert.equal(incidentEvents({ day: "2026-10-10", counts: three, repo: REPO }).length, 1);
  assert.deepEqual(incidentEvents({ day: "2026-10-11", counts: counts([["2026-10-09", 3], ["2026-10-11", 1]]), repo: REPO }), []);
  assert.deepEqual(incidentEvents({ day: "2026-10-11", counts: counts([["2026-10-10", null], ["2026-10-11", 1]]), repo: REPO }), []);
  assert.equal(streakEnding("2026-10-11", counts([["2026-10-11", 1]])), 1);
});
