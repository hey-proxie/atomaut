/**
 * no-token: DeclarationReading -- every input that reaches the gate is built here; with both slots held nothing is checked out, and no `gh` call runs
 *
 * THE TICK NEVER QUEUES FOR A SUITE SLOT (HEY-55). The gate runs a pull request's tests inside `work-tick.service`, which systemd ends after 600 s, and every test run now waits for
 * one of the host's two slots. With both held, the gate defers the run to a later tick.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { SLOT_DIR_ENV, SLOT_ENV } from "../suite-slots.ts";
import { ACCEPTANCE_GATE_SWITCH_ENV, gateUnarmedOnAcceptance } from "./tick/tick-decisions-and-flags.ts";

const scratch = mkdtempSync(join(tmpdir(), "gate-slot-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const HEAD = "a".repeat(40);
const BASE = "a11ign/a11ign";
const PR = { number: 1, headRefOid: HEAD, headRefName: "agent/x", author: { login: "bot" }, headRepository: { nameWithOwner: BASE }, isCrossRepository: false };

/** A plain holder of slot `index` in `dir`, resolved once the lock is its own. */
async function holdPlainly(dir: string, index: number) {
  const held = join(dir, `slot-${index}.held`);
  const holder = spawn("sh", ["-c", 'exec 9>>"$0"; flock -n 9 && { touch "$1"; exec sleep 30; }', join(dir, `slot-${index}.lock`), held], { stdio: "ignore" });
  while (!existsSync(held)) await new Promise((done) => setTimeout(done, 10));
  return holder;
}

test("with both slots held the acceptance run is deferred, and the pull request is withheld saying why", async () => {
  const holders = [await holdPlainly(scratch, 0), await holdPlainly(scratch, 1)];
  const env = { [ACCEPTANCE_GATE_SWITCH_ENV]: "on", [SLOT_DIR_ENV]: scratch, [SLOT_ENV]: undefined, A11IGN_ACCEPTANCE_REPO_ROOT: scratch };
  const gated = gateUnarmedOnAcceptance([1], { openPrs: [PR], scope: BASE, env, declared: { exact: ["bot"], pattern: [] }, stateDir: scratch, log: () => {}, outsideSwitches: () => ({}) });
  for (const holder of holders) holder.kill("SIGKILL");
  assert.deepEqual(gated.armable, []);
  assert.match(gated.withheld[0]?.why ?? "", /every test suite slot on this host is held/);
});
