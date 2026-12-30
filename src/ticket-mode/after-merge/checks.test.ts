// @ts-check
import assert from "node:assert/strict";
import { test } from "node:test";

import { closeCheck, decideFollowUp, emptyChecks, EVIDENCE_CHARS, followUpText } from "./checks.ts";
import { closed,run } from "./checks/records.test.support.ts";
import { seedChecks } from "./checks/seeding.ts";

test("A11-277: a person closes a check with one line of evidence, and a second close is refused, naming how it closed", () => {
  const seeded = seedChecks(emptyChecks(), [run("A11-179", ["Chairman session: no run reads Ready to merge."])], { now: 1000 });
  const answer = closeCheck(seeded, "A11-179#1", { request: { result: "failed", evidence: "  A11-174 read Ready to merge while red  ", by: "person" }, now: 2000 });
  assert.ok(answer.ok);
  assert.deepEqual(answer.check, { ...seeded.checks["A11-179#1"], state: "failed", result: "A11-174 read Ready to merge while red", closedBy: "person", closedAt: 2000 });
  assert.deepEqual(closeCheck(answer.file, "A11-179#1", { request: { result: "passed", evidence: "ok", by: "agent" }, now: 3000 }),
    { ok: false, status: 409, error: "A11-179#1 is already failed, closed by a person: A11-174 read Ready to merge while red" });
  assert.deepEqual(closeCheck(seeded, "A11-179#2", { request: { result: "passed", evidence: "ok", by: "person" }, now: 3000 }), { ok: false, status: 404, error: "no After-merge check A11-179#2" });
});

test("A11-277: evidence is one line of 1 to 300 characters", () => {
  const seeded = seedChecks(emptyChecks(), [run("A11-1", ["Chairman session: a check."])], { now: 1000 });
  const close = (evidence: string) => closeCheck(seeded, "A11-1#1", { request: { result: "passed", evidence, by: "person" }, now: 2000 });
  assert.deepEqual(close(" ".repeat(3)), { ok: false, status: 400, error: "evidence must say, in one line, what was seen" });
  assert.deepEqual(close("one\ntwo"), { ok: false, status: 400, error: "evidence must be one line" });
  assert.deepEqual(close("x".repeat(EVIDENCE_CHARS + 1)), { ok: false, status: 400, error: "evidence must be at most 300 characters" });
  assert.equal(close("x".repeat(EVIDENCE_CHARS)).ok, true);
});

test("A11-277: a failed check's follow-up text is pre-filled from the check, and is decided once", () => {
  const seeded = seedChecks(emptyChecks(), [run("A11-235", ["Chairman session: the next major arrives as a ticket."])], { now: 1000 });
  const failed = closed(seeded, "A11-235#1", { result: "failed" });
  assert.equal(followUpText(failed.checks["A11-235#1"]), [
    "Follow-up to A11-235: its after-merge check failed.", "", "The check: Chairman session: the next major arrives as a ticket.", "What was seen: the board showed it", "", "Related: A11-235.",
  ].join("\n"));
  assert.equal(followUpText({ ...failed.checks["A11-235#1"], noResult: true }).split("\n", 1)[0], "Follow-up to A11-235: its after-merge check got no result.");
  const decided = decideFollowUp(failed, "A11-235#1", "w-17");
  assert.ok(decided.ok);
  assert.equal(decided.check.followUp, "w-17");
  assert.deepEqual(decideFollowUp(decided.file, "A11-235#1", null), { ok: false, status: 409, error: "A11-235#1's follow-up is decided already: writer request w-17" });
  assert.deepEqual(decideFollowUp(seeded, "A11-235#1", null), { ok: false, status: 409, error: "A11-235#1 is open, and only a failed check has a follow-up" });
});
