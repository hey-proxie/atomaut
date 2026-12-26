// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the upkeep runs on a stand-in herdr; the child process has spies for herdr, git, bun, systemctl, launchctl and the network, so nothing real is reached
/**
 * HEY-29: the command run as the tool runs it, on a scratch machine whose programs and network are spied on.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { tree } from "../../lib/stand-ins/spy-fixture.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { BEFORE, AFTER, RUN, scratchMachine } from "./herdr-upkeep-rows.test.support.ts";

/** Asserts that the program and network spies of the scratch `machine` record a call, so an empty log after a run means no call was made. */
function assertSpiesRecord(machine: ReturnType<typeof scratchMachine>): void {
  spawnSync("herdr", ["probe"], { env: machine.env });
  machine.node("--input-type=module", "-e", "await fetch('http://127.0.0.1:9/').catch(() => {})");
  machine.node("--input-type=module", "-e", "import net from 'node:net'; try { net.connect(9, '127.0.0.1'); } catch {}");
  assert.deepEqual(machine.spyCalls(), ["herdr probe", "fetch http://127.0.0.1:9/", "connect"]);
  writeFileSync(machine.spyLog, "");
}

test("HEY-29 scenario 1: the command, run as the tool runs it, writes the Mac's rows before and after into the named directory and prints their absolute paths, before first", () => {
  const machine = scratchMachine();
  const ran = machine.run(machine.out);
  assert.equal(ran.status, 0, ran.stderr);
  const printed = ran.stdout.trimEnd().split("\n");
  assert.deepEqual(printed, [join(machine.out, BEFORE), join(machine.out, AFTER), join(machine.out, RUN)]);
  assert.ok(printed.every(isAbsolute));
  assert.deepEqual(Object.keys(tree(machine.out)).toSorted(compareCodeUnits), [AFTER, BEFORE, RUN]);
});

test("HEY-29 scenario 4: the command changes nothing on the host: no program or network spy is called, the host's home is as it was, and nothing is written but the named directory", () => {
  const machine = scratchMachine();
  assertSpiesRecord(machine);
  const homeBefore = tree(machine.home);
  const ran = machine.run(machine.out);
  assert.equal(ran.status, 0, ran.stderr);
  assert.deepEqual(machine.spyCalls(), []);
  assert.deepEqual(tree(machine.home), homeBefore);
  assert.deepEqual(readdirSync(machine.tmp), []);
  assert.deepEqual(readdirSync(machine.root).toSorted(compareCodeUnits), ["home", "network-spy.mjs", "out", "spies", "spy-calls.log", "tmp"]);
});
