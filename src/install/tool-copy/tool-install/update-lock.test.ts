import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { updateFixture } from "../../update/update-fixture.ts";
import { isUpdateRunning, withUpdateLock } from "./update-lock.ts";

test("two updates never run at once: the lock refuses a live holder by name, and a holder that is gone is taken over", () => {
  const rig = updateFixture();
  const lock = join(rig.tool, "update.lock");
  mkdirSync(rig.tool, { recursive: true });
  const ran: string[] = [];
  withUpdateLock(rig.tool, () => {
    ran.push("first");
    assert.throws(() => withUpdateLock(rig.tool, () => { ran.push("second"); }, () => true), /another atomaut update is running \(pid \d+\)/);
  });
  assert.deepEqual(ran, ["first"]);
  assert.equal(existsSync(lock), false, "released when the work ends");
  writeFileSync(lock, "999999\n");
  withUpdateLock(rig.tool, () => { ran.push("taken over"); }, () => false);
  assert.deepEqual(ran, ["first", "taken over"]);
  assert.throws(() => withUpdateLock(rig.tool, () => { throw new Error("work failed"); }), /work failed/);
  assert.equal(existsSync(lock), false, "released when the work throws");
});

/**
 * The lock file of a running update: held by process 4242 when its path is the tool's.
 * @param path the file read
 */
const lock = (path: string): string | null => (path === "/tool/update.lock" ? "4242\n" : null);

test("HEY-280: an update is running while its lock names a live process", () => {
  assert.equal(isUpdateRunning("/tool", lock, (pid) => pid === 4242), true);
  assert.equal(isUpdateRunning("/tool", lock, () => false), false);
  assert.equal(isUpdateRunning("/tool", () => null, () => true), false);
});
