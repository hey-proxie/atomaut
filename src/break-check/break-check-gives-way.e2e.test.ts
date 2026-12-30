/** HEY-575: a real check gives its slot to a run that waits for one, between two runs of the tests, and goes on once that one has left */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { holdSuiteSlot } from "../suite-slots/suite-slot-hold-program.ts";
import { clearWaiting, hasSlotHolderBelow, holdersIn, recordWaiting } from "../suite-slots/suite-slot-record.ts";
import { SLOT_DIR_ENV, SLOT_ENV } from "../suite-slots/suite-slots-program.ts";
import type { Condition, Slot } from "./host-share/give-way.types.ts";
import { slotOf } from "./host-share/give-way-board.ts";
import { assertLines, bareRepository, checked, faultsFile, restoreAfterEach } from "./own-forms.e2e.test.support.ts";

const skip = process.platform !== "linux" && "suite slots are taken on Linux only";
const LOOK_EVERY_MS = 20;
restoreAfterEach("CI", SLOT_ENV, SLOT_DIR_ENV);

/** A run of the tests that notes the value it saw in `log` and then waits for the file `go`. */
const checkScript = (log: string, go: string): string => `import { appendFileSync, existsSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { value } from "./value.mjs";
appendFileSync(${JSON.stringify(log)}, value + String.fromCharCode(10));
while (!existsSync(${JSON.stringify(go)})) await sleep(20);
process.exit(value === 1 ? 0 : 1);`;

/** This process is put in no slot and on no runner, with a slot folder of the test's own: the run's is shared with the files that run beside this one. A run that waits is made up under the parent's pid, since giving a slot up deletes the waiting record of the process that had it. */
function outsideSlots(): string {
  const folder = temporaryDirectory("break-check-slots-");
  process.env[SLOT_DIR_ENV] = folder;
  delete process.env.CI;
  Reflect.deleteProperty(process.env, SLOT_ENV);
  return folder;
}

async function until(isMet: Condition): Promise<void> {
  while (!isMet()) await sleep(LOOK_EVERY_MS);
}

test("HEY-575: a waiting run gets the slot before a second trial starts, and the check then tries every fault once", { skip, timeout: 60_000 }, async () => {
  const folder = outsideSlots();
  const shared = temporaryDirectory("break-check-gives-way-");
  const [log, go] = [join(shared, "log"), join(shared, "go")];
  const runs = (): string[] => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []);
  const root = bareRepository({ "value.mjs": "export const value = 1;\n", "check.mjs": checkScript(log, go), "faults.json": faultsFile([["two", "value.mjs", "1", "2"], ["three", "value.mjs", "1", "3"]]) });
  const checking = checked(root, ["--faults", "faults.json", "--", "node", "check.mjs"], { canSandbox: async () => false });
  await until(() => runs().length === 1);
  assert.equal(holdersIn(folder).length, 1, "CONTROL: the check holds a slot");
  recordWaiting({ dir: folder, pid: process.ppid, began: Date.now(), label: "another run", write: () => {} });
  writeFileSync(go, "");
  await until(() => holdersIn(folder).length === 0);
  assert.deepEqual(runs(), ["1"], "the slot is free before a second trial starts");
  clearWaiting(folder, process.ppid);
  const { code, report } = await checking;
  assert.equal(code, 0, report);
  assert.deepEqual(runs().toSorted((a, b) => a.localeCompare(b)), ["1", "2", "3"]);
  assertLines(report, "break-check: gives way to another run", "It gave way to other runs once", "2 faults, 2 tried, 2 caught");
});

test("HEY-575: taking the slot again and again leaves no listener behind", { skip }, async () => {
  outsideSlots();
  const before = process.listenerCount("exit");
  const slot = slotOf(await holdSuiteSlot({ label: "again and again" }));
  for (let time = 0; time < 4; time += 1) await releasedAndTaken(slot);
  await slot.release();
  assert.equal(process.listenerCount("exit"), before);
});

async function releasedAndTaken(slot: Slot): Promise<void> {
  await slot.release();
  await slot.take(new AbortController().signal);
}

test("HEY-575: a slot held below the budget run by another process counts, and the check's own does not", { skip }, async () => {
  const folder = outsideSlots();
  const release = await holdSuiteSlot({ label: "below" });
  assert.equal(hasSlotHolderBelow(folder, process.ppid), false, "the check's own");
  assert.equal(hasSlotHolderBelow(folder, process.ppid, 0), true, "another's");
  assert.equal(hasSlotHolderBelow(folder, process.pid, 0), false, "one that is not below");
  await release();
});
