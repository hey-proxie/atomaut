// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- a record in a temp dir; nothing is spawned
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { isHoldStanding, readRebootHold, rebootHoldPath, rebootHoldStore } from "./reboot-hold.ts";

test("the hold round-trips, is gone once cleared, and a corrupt one is unreadable", () => {
  const directory = temporaryDirectory("reboot-hold-");
  const store = rebootHoldStore({ stateDir: () => directory, bootId: () => "boot-1" });
  assert.deepEqual(readRebootHold(rebootHoldPath(directory)), { kind: "none" });
  store.write(10, 20);
  assert.deepEqual(readRebootHold(rebootHoldPath(directory)), { kind: "held", hold: { since: 10, until: 20, bootId: "boot-1" } });
  writeFileSync(rebootHoldPath(directory), "{torn");
  assert.equal(readRebootHold(rebootHoldPath(directory)).kind, "unreadable");
  writeFileSync(rebootHoldPath(directory), "null");
  assert.equal(readRebootHold(rebootHoldPath(directory)).kind, "unreadable");
  store.clear();
  assert.deepEqual(readRebootHold(rebootHoldPath(directory)), { kind: "none" });
});

test("it stands before `until` on the same boot only", () => {
  const hold = { since: 10, until: 20, bootId: "boot-1" };
  assert.equal(isHoldStanding(hold, 19, "boot-1"), true);
  assert.equal(isHoldStanding(hold, 20, "boot-1"), false);
  assert.equal(isHoldStanding(hold, 19, "boot-2"), false);
  assert.equal(isHoldStanding(hold, 19, null), false);
});

test("a write without a state directory or a boot id throws, so the reboot does not go on unheld", () => {
  assert.throws(() => rebootHoldStore({ stateDir: () => null, bootId: () => "b" }).write(1, 2), /state directory is unknown/);
  assert.throws(() => rebootHoldStore({ stateDir: () => temporaryDirectory("reboot-hold-"), bootId: () => null }).write(1, 2), /boot's id/);
});
