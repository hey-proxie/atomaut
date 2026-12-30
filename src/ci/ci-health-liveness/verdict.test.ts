/** The verdict on the week's report. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { COMMENT, DISPATCH_RUN, GRACE_ENDS, HEADING, read,SCHEDULE_RUN, SLOT_AT } from "../ci-health-liveness.test.support.ts";
import { headingForRun } from "./cron-slot.ts";
import { GRACE_HOURS, VERDICT } from "./verdict.ts";

test("the grace is six hours, the row's floor from #965's five-hour lateness", () => {
  assert.equal(GRACE_HOURS, 6);
  assert.equal(read({}).graceEndsAt, GRACE_ENDS);
});

test("PRESENT: the week's schedule run and its comment both exist", () => {
  const reading = read({ runs: [DISPATCH_RUN, SCHEDULE_RUN], comments: [COMMENT] });
  assert.equal(reading.verdict, VERDICT.PRESENT);
  assert.equal(reading.runId, SCHEDULE_RUN.id);
  assert.equal(reading.heading, HEADING);
});

test("NOT YET: one minute before the grace ends, with nothing there yet", () => {
  const reading = read({ now: new Date("2026-10-05T12:42:00Z") });
  assert.equal(reading.verdict, VERDICT.NOT_YET);
  assert.equal(reading.slotAt, SLOT_AT);
});

test("the grace's own minute is SILENT: NOT YET ends AT the grace, not a minute after", () => {
  assert.equal(read({ now: new Date(GRACE_ENDS) }).verdict, VERDICT.SILENT);
});

test("NOT YET also covers a run whose comment is still on its way, and PRESENT does not wait for the grace", () => {
  const early = new Date("2026-10-05T07:30:00Z");
  assert.equal(read({ now: early, runs: [SCHEDULE_RUN] }).verdict, VERDICT.NOT_YET);
  assert.equal(read({ now: early, runs: [SCHEDULE_RUN], comments: [COMMENT] }).verdict, VERDICT.PRESENT);
});

test("SILENT: grace passed, no schedule run, and the workflow's state is printed beside it", () => {
  const reading = read({ runs: [DISPATCH_RUN], workflowState: "disabled_inactivity" });
  assert.equal(reading.verdict, VERDICT.SILENT);
  assert.notEqual(reading.verdict, VERDICT.PRESENT);
  assert.match(reading.detail, /workflow state: disabled_inactivity/);
});

test("SILENT, never PRESENT: a comment with the right heading but no schedule run behind it (a dispatch posted it)", () => {
  const reading = read({ runs: [DISPATCH_RUN], comments: [COMMENT] });
  assert.equal(reading.verdict, VERDICT.SILENT);
  assert.match(reading.detail, /a CI-health comment exists, but no `schedule` run produced one/);
});

test("a dispatch run INSIDE the slot's week is not a schedule run: the Monday comment must come from the schedule", () => {
  const dispatchedMonday = { ...DISPATCH_RUN, id: 2, created_at: "2026-10-05T08:00:00Z" };
  assert.equal(read({ runs: [dispatchedMonday], comments: [COMMENT] }).verdict, VERDICT.SILENT);
});

test("a schedule run of an EARLIER week is not this slot's run", () => {
  const lastWeek = { ...SCHEDULE_RUN, id: 1, created_at: "2026-09-28T07:00:00Z" };
  assert.equal(read({ runs: [lastWeek], comments: ["## CI health, week of 2026-09-21"] }).verdict, VERDICT.SILENT);
});

test("NO COMMENT: a schedule run and no comment (the positive control: a function returning PRESENT here is RED)", () => {
  const reading = read({ runs: [SCHEDULE_RUN], comments: [] });
  assert.equal(reading.verdict, VERDICT.NO_COMMENT);
  assert.notEqual(reading.verdict, VERDICT.PRESENT);
  assert.match(reading.detail, /37200000001/);
});

test("NO COMMENT, not PRESENT: another week's heading is not this week's comment", () => {
  const dispatchWeek = "## CI health, week of 2026-09-26\n\n...";
  assert.equal(read({ runs: [SCHEDULE_RUN], comments: [dispatchWeek] }).verdict, VERDICT.NO_COMMENT);
});

test("a run GitHub delayed past midnight is looked for under the heading its own day would write", () => {
  const lateRun = { ...SCHEDULE_RUN, created_at: "2026-10-06T01:00:00Z" };
  assert.equal(headingForRun(lateRun.created_at), "## CI health, week of 2026-09-29");
  const now = new Date("2026-10-06T03:00:00Z");
  assert.equal(read({ now, runs: [lateRun], comments: ["## CI health, week of 2026-09-29"] }).verdict, VERDICT.PRESENT);
  assert.equal(read({ now, runs: [lateRun], comments: [COMMENT] }).verdict, VERDICT.NO_COMMENT);
});

function assertInconclusive(name: string, over: object) {
  const reading = read({ runs: [SCHEDULE_RUN], comments: [COMMENT], ...over });
  assert.equal(reading.verdict, VERDICT.CANNOT_TELL, name);
  assert.match(reading.detail, /INCONCLUSIVE, not healthy/, name);
}

test("CANNOT TELL: a null list, whichever one, is never read as healthy", () => {
  for (const [name, over] of [["runs", { runs: null }], ["comments", { comments: null }], ["slot", { slot: null }]] as [string, object][]) assertInconclusive(name, over);
  assert.equal(read({ runs: null, comments: null }).verdict, VERDICT.CANNOT_TELL);
});

test("CANNOT TELL names the lookup that failed, and a null list inside the grace is still CANNOT TELL", () => {
  const reading = read({ now: new Date("2026-10-05T08:00:00Z"), runs: null, comments: [COMMENT] });
  assert.equal(reading.verdict, VERDICT.CANNOT_TELL);
  assert.match(reading.detail, /schedule` runs/);
});
