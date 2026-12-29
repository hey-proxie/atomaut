/** HEY-575: the limit holds for the worker's own faults and on a busy host, and a setting that is no number of faults is refused */
import assert from "node:assert/strict";
import { test } from "node:test";

import { ownSlotFolder, servedBoard } from "../packaging/suite-slots/suite-board.test.support.ts";
import { holdSuiteSlot } from "../suite-slots/suite-slot-hold-program.ts";
import { SLOT_DIR_ENV, SLOT_ENV, slotDirectory } from "../suite-slots/suite-slots-program.ts";
import { assertLines, bareRepository, checked, faultsFile, restoreAfterEach } from "./own-forms.e2e.test.support.ts";

const manifest = (most: number): string => JSON.stringify({ atomaut: { breakCheckFaults: most } });
const VALUES = "export const one = 1;\nexport const two = 2;\n";
/** Passes whatever the sources say, so every fault that is tried gets a row. */
const COMMAND = ["--", "node", "-e", ""];
restoreAfterEach("CI", SLOT_ENV, SLOT_DIR_ENV, "ATOMAUT_HOST", "ATOMAUT_TICKET_HOST", "ATOMAUT_BUDGET_RUN", "ATOMAUT_BUDGET_JOBS");

/** Another run's suite holds a slot of a folder of this file's own, and the board this process asks has no room for one more. */
async function busyHost() {
  assert.ok(process.env[SLOT_DIR_ENV] !== undefined && slotDirectory() !== slotDirectory({}), `this test would take a slot of the host: ${SLOT_DIR_ENV} is not the run's own`);
  delete process.env.CI;
  Reflect.deleteProperty(process.env, SLOT_ENV);
  ownSlotFolder();
  const board = await servedBoard();
  for (const [name, value] of Object.entries(board.env)) {
    if (value === undefined) Reflect.deleteProperty(process.env, name);
    else process.env[name] = value;
  }
  const release = await holdSuiteSlot({ label: "another run", env: { ...process.env } });
  board.block();
  return async () => {
    board.open();
    await release();
    await board.close();
  };
}

test("HEY-575: a check that found the host busy says what it chose too", { skip: process.platform !== "linux" && "suite slots are taken on Linux only" }, async () => {
  const root = bareRepository({ "package.json": manifest(1), "values.ts": "" }, { "values.ts": VALUES });
  const free = await busyHost();
  const { report } = await checked(root, ["--base", "HEAD", ...COMMAND], { slotWaitMs: 200 });
  await free();
  assertLines(report, "the host was busy", "1 was chosen", "2 faults, 1 chosen, 0 tried");
});

test("HEY-575: a faults file over the limit is limited too, and names those it did not choose", async () => {
  const faults = faultsFile([["first", "values.ts", "= 1", "= 9"], ["second", "values.ts", "= 2", "= 9"]]);
  const root = bareRepository({ "package.json": manifest(1), "values.ts": VALUES }, { "faults.json": faults });
  const { report } = await checked(root, ["--faults", "faults.json", ...COMMAND]);
  assertLines(report, "2 faults are in the faults file, in 1 file. 1 was chosen", "| values.ts:2 | second | NOT CAUGHT |", "| values.ts:1 | first | not chosen |", "2 faults, 1 chosen, 1 tried");
});

test("HEY-575: a limit that is no number of faults is exit 2 and names the key", async () => {
  const root = bareRepository({ "package.json": manifest(0), "values.ts": "" }, { "values.ts": VALUES });
  const { code, report } = await checked(root, ["--base", "HEAD", ...COMMAND]);
  assert.equal(code, 2);
  assertLines(report, "`atomaut.breakCheckFaults` in the checkout's package.json is 0");
});
