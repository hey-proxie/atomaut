/**
 * agent-org#1578: THE OUTSIDE HOME OF a11ign's `deliberateRefusals` JOB, FLAG `outside.refusals`, SHIPPED OFF, SHADOW WHEN ON.
 *
 *   1. OFF IS NOTHING: absent, `false`, a non-boolean and a file that is not JSON all read off, and off reads, asks and writes nothing.
 *   2. ON IS SHADOW: the verdict is recorded beside the job's and nothing is armed, labelled, commented or refused (the only `gh` the pass makes is the verdict's own reads).
 *   3. THE SECOND ACTOR FINDS THE WORK DONE: a head already recorded is not asked again.
 *   4. AGENT PULL REQUESTS ONLY, AND ONLY ONCE THE JOB HAS SPOKEN: a fork, a non-org author, a job still running or cancelled are skipped.
 * The real verdict is reached once, against the fake code host, which refuses each read it makes; every other case injects `verdictOf`, so no token is read.
 */
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OUTSIDE_REFUSALS_FLAG, outsideRefusalsOn } from "../../decisions/deliberate-refusal.ts";
import { REFUSALS_JOB, refusalsJobVerdict } from "../../work-gate/pr-orders/pr-gate-readings.ts";
import { ORG_LOGINS } from "../../messaging/sources/readers.ts";
import { forgetActivation } from "../../plugins/fakes/messages/messaging-world.test.support.ts";

const directory = mkdtempSync(join(tmpdir(), "outside-refusals-"));
after(() => rmSync(directory, { recursive: true, force: true }));
const declared = (name: string, text: string | null): string => {
  const path = join(directory, name);
  if (text !== null) writeFileSync(path, text);
  return path;
};
const quiet = { diagnostic: () => {}, state: {} as never };
const AUTHOR = ORG_LOGINS[0];
const jobRun = (conclusion: string | null, status = "COMPLETED", name = REFUSALS_JOB) => ({ name, status, conclusion, completedAt: "2026-10-16T10:00:00Z" });
const pr = (number: number, over: Record<string, unknown> = {}) => ({
  number, headRefOid: `${String(number).padStart(2, "0")}c0ffee1234`, isCrossRepository: false, author: { login: AUTHOR }, statusCheckRollup: [jobRun("SUCCESS")], ...over,
});
afterEach(() => forgetActivation());
test("the flag is `outside.refusals`, and only the literal `true` in an object of booleans turns it on", () => {
  assert.equal(OUTSIDE_REFUSALS_FLAG, "outside.refusals");
  assert.equal(outsideRefusalsOn(declared("flag-on.json", '{ "outside.refusals": true, "model-routing": true }'), quiet), true);
  for (const [name, text] of [
    ["absent.json", null], ["false.json", '{ "outside.refusals": false }'], ["unset.json", '{ "outside.arm": true }'],
    ["string.json", '{ "outside.refusals": "true" }'], ["number.json", '{ "outside.refusals": 1 }'], ["broken.json", "{ not json"],
  ] as const) assert.equal(outsideRefusalsOn(declared(name, text), quiet), false, `${name} reads off`);
});

test("the job's verdict is the NEWEST run's, and a skipped job is a pass", () => {
  assert.equal(refusalsJobVerdict(pr(20)), "pass");
  assert.equal(refusalsJobVerdict({ statusCheckRollup: [jobRun("SKIPPED")] }), "pass");
  for (const conclusion of ["FAILURE", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE"]) assert.equal(refusalsJobVerdict({ statusCheckRollup: [jobRun(conclusion)] }), "refuse", conclusion);
  for (const missing of [undefined, null, [], "x", [jobRun("SUCCESS", "COMPLETED", "other")], [jobRun("CANCELLED")], [jobRun(null, "QUEUED")], [jobRun("WEIRD")]]) {
    assert.equal(refusalsJobVerdict({ statusCheckRollup: missing }), null, `absence is not a pass: ${JSON.stringify(missing)}`);
  }
  const older = { ...jobRun("FAILURE"), completedAt: "2026-10-16T09:00:00Z" }, newer = { ...jobRun("SUCCESS"), completedAt: "2026-10-16T11:00:00Z" };
  assert.equal(refusalsJobVerdict({ statusCheckRollup: [newer, older] }), "pass", "a superseded failure does not outlive its rerun");
  assert.equal(refusalsJobVerdict({ statusCheckRollup: [older, { ...newer, conclusion: "FAILURE" }] }), "refuse");
});
