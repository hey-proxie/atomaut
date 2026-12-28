import { activeDrain, CLEAN_CYCLE, DRAINED_ROSTER, DRAINED_SESSIONS, DRAINED_SESSIONS_TEXT, drainedRoles, drainInForce, drainReason, FIXTURE_DIR, forgetActivation, reading, STANDING, withoutDrainField } from "./drain-roster-fixture.ts";
import { PROJECT } from "./drain-roster-fixture.ts";

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, test } from "node:test";

import { committedProject } from "../../lib/git/project-git.test.support.ts";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { SpareRoster } from "./wake-drain.types.ts";

after(standInForFile(committedProject(PROJECT)));
after(() => rmSync(FIXTURE_DIR, { recursive: true, force: true }));
afterEach(() => forgetActivation());

test("#2505: the drain reader finds the mark in a roster that has one, and finds none in the same roster without it", () => {
  const directory = mkdtempSync(join(tmpdir(), "wake-drain-reader-"));
  try {
    assertDrainReaderFinds(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertDrainReaderFinds(directory: string): void {
  assert.deepEqual(drainedRoles(DRAINED_SESSIONS), STANDING, "the fixture marks exactly the three standing engineers");
  assert.deepEqual(drainedRoles(withoutDrainField(directory)), []);
  assert.deepEqual(DRAINED_ROSTER, STANDING, "and lists them, in file order, ahead of the family");
}


test("#2324: a spare is never marked drained", () => {
  const spares = (JSON.parse(DRAINED_SESSIONS_TEXT) as SpareRoster).live.filter((entry) => entry.spare === true).map((entry) => entry.name);
  assert.ok(spares.length > 0, "POSITIVE CONTROL: the roster has a spare, or the emptiness below is two empty lists agreeing");
  assert.deepEqual(spares.filter((r) => drainedRoles(DRAINED_SESSIONS).includes(r)), [], "a spare is disposable and is ended by the teardown; draining one would leave no role to spawn into");
});

test("#2324: drainInForce -- in force until the NEWEST line fails, and an empty ledger is in force", () => {
  assert.equal(drainInForce([]), true, "nothing has failed, and nothing else would ever start the count");
  assert.equal(drainInForce([{ clean: true }, { clean: true }]), true);
  assert.equal(drainInForce([{ clean: true }, { clean: false }]), false);
  assert.equal(drainInForce([{ clean: false }, { clean: true }]), true, "the MOST RECENT line decides, not the worst");
});

test("#2324: an unreadable ledger line is a FAILED cycle, so it lifts the drain instead of hiding behind the last clean one", () => {
  assert.deepEqual(activeDrain({ cycles: "x", read: reading(`${CLEAN_CYCLE}\nnot json\n`), sessions: DRAINED_SESSIONS }), []);
});


test("#2324 (3): a drained role is refused with a reason that NAMES the drain, and says what still reaches it", () => {
  const reason = drainReason("worker-judge", STANDING);
  assert.ok(reason);
  assert.match(reason as string, /worker-judge is DRAINED/);
  assert.match(reason as string, /"drain": true/);
  assert.match(reason as string, /sessions\.json/);
  assert.match(reason as string, /rework and review orders on a row you hold still reach you/);
});

test("#2324 (3) POSITIVE CONTROLS: a spare and an undrained role are not refused, and neither is anyone once the drain lifted", () => {
  assert.equal(drainReason("worker-4", STANDING), null, "a spare is not marked drain");
  assert.equal(drainReason("orchestrator", STANDING), null);
  assert.equal(drainReason("worker-judge", []), null, "the drain lifts itself: `activeDrain` returns none after a failed cycle");
});
