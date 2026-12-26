/**
 * no-token: DeclarationReading -- every input that reaches the gate is built here; with both slots held nothing is checked out, and no `gh` call runs
 *
 * THE TICK NEVER QUEUES FOR A SUITE SLOT (HEY-55). The gate runs a pull request's tests inside `work-tick.service`, which systemd ends after 600 s, and every test run now waits for
 * one of the host's two slots. With both held, the gate defers the run to a later tick.
 * In a sandbox that hides `/proc/locks` the gate cannot see the slots held, so it goes on and stops at the body the pull request here does not carry.
 */
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { locksAreListed } from "../packaging/slot-ceiling/slot-lock.test.support.ts";
import { SLOT_DIR_ENV, SLOT_ENV } from "../suite-slots/suite-slots-program.ts";
import { ACCEPTANCE_GATE_SWITCH_ENV, gateUnarmedOnAcceptance } from "./tick/tick-decisions-and-flags.ts";

const scratch = mkdtempSync(join(tmpdir(), "gate-slot-"));
const holders: ChildProcess[] = [];
after(() => {
  for (const holder of holders) holder.kill("SIGKILL");
  rmSync(scratch, { recursive: true, force: true });
});

const HEAD = "a".repeat(40);
const BASE = "a11ign/a11ign";
const PR = { number: 1, headRefOid: HEAD, headRefName: "agent/x", author: { login: "bot" }, headRepository: { nameWithOwner: BASE }, isCrossRepository: false };

/** A plain holder of slot `index` in `scratch`, resolved once the lock is its own. */
async function holdPlainly(index: number) {
  const held = join(scratch, `slot-${index}.held`);
  const holder = spawn("sh", ["-c", 'exec 9>>"$0"; flock -n 9 && { touch "$1"; exec sleep 30; }', join(scratch, `slot-${index}.lock`), held], { stdio: "ignore" });
  holders.push(holder);
  while (!existsSync(held)) {
    assert.equal(holder.exitCode, null, `the holder took slot ${index}`);
    await new Promise((done) => setTimeout(done, 10));
  }
}

test("with both slots held the acceptance run is deferred, and the pull request is withheld saying why", async () => {
  await holdPlainly(0);
  await holdPlainly(1);
  const environment = { [ACCEPTANCE_GATE_SWITCH_ENV]: "on", [SLOT_DIR_ENV]: scratch, [SLOT_ENV]: undefined, A11IGN_ACCEPTANCE_REPO_ROOT: scratch };
  const gated = gateUnarmedOnAcceptance([1], { openPrs: [PR], scope: BASE, env: environment, declared: { exact: ["bot"], pattern: [] }, stateDir: scratch, log: () => {}, outsideSwitches: () => ({}) });
  assert.deepEqual(gated.armable, []);
  const stopsAtTheMissingBody = /the pull request's body was not read/;
  const why = locksAreListed(scratch) ? /every test suite slot on this host is held/ : stopsAtTheMissingBody;
  assert.match(gated.withheld[0]?.why ?? "", why);
});
