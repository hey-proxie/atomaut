/** HEY-575: a real check gives its slot to a run that waits for one, between two runs of the tests, and goes on once that one has left */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { holdSuiteSlot } from "../suite-slots/suite-slot-hold-program.ts";
import { clearWaiting, hasSlotHolderBelow, lockedSlots, recordWaiting } from "../suite-slots/suite-slot-record.ts";
import { SLOT_COUNT, SLOT_DIR_ENV, SLOT_ENV, slotDirectory } from "../suite-slots/suite-slots-program.ts";
import type { Condition, Slot } from "./give-way.types.ts";
import { slotOf } from "./give-way-board.ts";
import { assertLines, bareRepository, checked, faultsFile, restoreAfterEach } from "./own-forms.e2e.test.support.ts";

const skip = process.platform !== "linux" && "suite slots are taken on Linux only";
const SLOTS = Array.from({ length: SLOT_COUNT }, (_, index) => index);
const HOST_FOLDER = slotDirectory({});
const LOOK_EVERY_MS = 20;
restoreAfterEach("CI", SLOT_ENV);

/** A run of the tests that notes the value it saw in `log` and then waits for the file `go`. */
const checkScript = (log: string, go: string): string => `import { appendFileSync, existsSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { value } from "./value.mjs";
appendFileSync(${JSON.stringify(log)}, value + String.fromCharCode(10));
while (!existsSync(${JSON.stringify(go)})) await sleep(20);
process.exit(value === 1 ? 0 : 1);`;

/** This process is put in no slot and on no runner. The folder its slots are in is checked first, so that a lost guard takes none of the host's. */
function outsideSlots(): string {
  const folder = slotDirectory();
  assert.ok(process.env[SLOT_DIR_ENV] !== undefined && folder !== HOST_FOLDER, `this test would take a slot of the host: ${SLOT_DIR_ENV} is not the run's own`);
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
  assert.equal(lockedSlots(folder, SLOTS), 1, "CONTROL: the check holds a slot");
  recordWaiting({ dir: folder, pid: process.pid, began: Date.now(), label: "another run", write: () => {} });
  writeFileSync(go, "");
  await until(() => lockedSlots(folder, SLOTS) === 0);
  assert.deepEqual(runs(), ["1"], "the slot is free before a second trial starts");
  clearWaiting(folder, process.pid);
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
  await release();
});
