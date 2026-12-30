/** HEY-505: a test of break-check never touches the host's suite slots, and a check that has ended holds none while its process lives on */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { noBoard, ownSlotFolder, servedBoard } from "../packaging/suite-slots/suite-board.test.support.ts";
import type { BoardEnvironment } from "../packaging/suite-slots/suite-board.test.support.types.ts";
import { assertSlotsFreed } from "../suite-slots/slots-freed.test.support.ts";
import { holdSuiteSlot } from "../suite-slots/suite-slot-hold-program.ts";
import { RUNS_LOG } from "../suite-slots/suite-slot-record/slot-folder.ts";
import { SLOT_DIR_ENV, SLOT_ENV, slotDirectory } from "../suite-slots/suite-slots-program.ts";
import { assertLines, bareRepository, checked, faultsFile, restoreAfterEach } from "./own-forms.e2e.test.support.ts";

const skip = process.platform !== "linux" && "suite slots are taken on Linux only";
const SLOTS = [0, 1];
const HOST_FOLDER = slotDirectory({});
restoreAfterEach("CI", SLOT_ENV, SLOT_DIR_ENV, "ATOMAUT_HOST", "ATOMAUT_TICKET_HOST", "ATOMAUT_BUDGET_RUN", "ATOMAUT_BUDGET_JOBS");

/** Take one of the slots, as another run would. */
const hold = () => holdSuiteSlot({ label: "another run", env: { ...process.env } });

/** The pids the slot folder `directory` has recorded a run of. */
const recordedPids = (directory: string): string[] =>
  (existsSync(join(directory, RUNS_LOG)) ? readFileSync(join(directory, RUNS_LOG), "utf8").split("\n").map((line) => line.split("\t", 3)[2]) : []);

/** Another test file of the same run holds a slot in the run's folder, which all its files share and where no count keeps them from running at once (HEY-552). */
async function neighbourSuite() {
  outsideSlots();
  asking(noBoard());
  const release = await hold();
  Reflect.deleteProperty(process.env, SLOT_ENV);
  return release;
}

/** This process is put in no slot and on no runner, as a test file run by hand is. The run's slot folder is checked first, so that a lost guard takes none of the host's. */
function outsideSlots(): void {
  assert.ok(process.env[SLOT_DIR_ENV] !== undefined && slotDirectory() !== HOST_FOLDER, `this test would take a slot of the host: ${SLOT_DIR_ENV} is not the run's own`);
  delete process.env.CI;
  Reflect.deleteProperty(process.env, SLOT_ENV);
}

/** This process asks the board of `environment`, under its lease. */
function asking(environment: BoardEnvironment): void {
  for (const [name, value] of Object.entries(environment)) {
    if (value === undefined) Reflect.deleteProperty(process.env, name);
    else process.env[name] = value;
  }
}

/** A check in a slot folder of this file's own takes a slot there, never the host's, and gives it up. */
async function assertCheckTakesItsOwnSlot(): Promise<void> {
  const folder = ownSlotFolder();
  asking(noBoard());
  assertLines(await checkedHere(60_000), "1 faults, 1 tried, 1 caught");
  assert.ok(recordedPids(folder).includes(String(process.pid)), "CONTROL: a slot was taken");
  assert.equal(recordedPids(HOST_FOLDER).includes(String(process.pid)), false, "the host's folder was touched");
  await assertSlotsFreed(folder, SLOTS);
  assert.equal(process.env[SLOT_ENV], undefined);
}

/** A check of one fault, run in this process, which waits `slotWaitMs` for a slot. */
async function checkedHere(slotWaitMs: number): Promise<string> {
  const root = bareRepository({ "value.mjs": "export const value = 1;\n", "faults.json": faultsFile([["two", "value.mjs", "1", "2"]]) });
  const argv = ["--faults", "faults.json", "--", "node", "-e", "import('./value.mjs').then(({ value }) => process.exit(value === 1 ? 0 : 1))"];
  const { report } = await checked(root, argv, { slotWaitMs });
  return report;
}

test("HEY-505: a check takes its slot in the run's own folder, never the host's, and gives it up when it ends", { skip }, async () => {
  const neighbour = await neighbourSuite();
  try {
    await assertCheckTakesItsOwnSlot();
  } finally {
    await neighbour();
  }
});

test("HEY-505: a check that found the host busy stops waiting, and takes no slot once one is free", { skip }, async () => {
  outsideSlots();
  const folder = ownSlotFolder();
  const board = await servedBoard();
  asking(board.env);
  const running = await hold();
  board.block();
  assertLines(await checkedHere(200), "the host was busy");
  board.open();
  await running();
  await new Promise((done) => setTimeout(done, 2500));
  await assertSlotsFreed(folder, SLOTS);
  assert.equal(existsSync(join(folder, `waiting-${process.pid}`)), false);
  await board.close();
});

test("HEY-505: a slot got as its wait ends is given back", { skip }, async () => {
  outsideSlots();
  const folder = ownSlotFolder();
  asking(noBoard());
  await assert.rejects(holdSuiteSlot({ label: "late", env: { ...process.env }, signal: AbortSignal.abort() }), { name: "AbortError" });
  await assertSlotsFreed(folder, SLOTS);
});
