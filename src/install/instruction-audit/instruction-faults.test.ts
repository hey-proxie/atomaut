/** HEY-639: each planted fault, and its harmless twin, still has its place in the file it goes in. No copy is made and no check is run. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import type { Fault } from "../../../scripts/trials/instruction-faults.types.ts";
import { FAULTS } from "../../../scripts/trials/instruction-faults-program.ts";

const PLANTED = [
  ["lint error", "debugger;", "HARMLESS"],
  ["unguarded rm in a brief", "rm -rf $DIR/*", "Keep it short."],
  ["state directory spelled in source", ".cache/atomaut/state", 'SPELLED = "state"'],
  ["unit test that starts a program", 'execFileSync("true")', "starts nothing"],
  ["changed condition no test holds", "rule.line === 1 ?", "rule.line <= 0 ?"],
] as const;

/** A copy that holds a planted fault has no place left for it, and these tests would then count as catching it. */
const inFaultCopy = { skip: process.env.INSTRUCTION_FAULT_COPY === "1" };

const read = (path: string): string => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

test("HEY-639: each of the five faults changes its file as it says, and its twin breaks nothing of the kind", inFaultCopy, () => {
  assert.deepEqual(FAULTS.map(({ name }) => name), PLANTED.map(([name]) => name));
  for (const [index, fault] of FAULTS.entries()) assertPlants(fault, PLANTED[index]);
});

function assertPlants({ path, plant, harmless }: Fault, [, planted, twin]: readonly string[]): void {
  const text = read(path);
  assert.deepEqual([plant(text).includes(planted), harmless(text).includes(twin), harmless(text).includes(planted)], [true, true, false], path);
}

test("HEY-639: the planted unguarded rm is asked of the test that reads the instructions", () => {
  const rm = FAULTS.find(({ name }) => name === "unguarded rm in a brief");
  assert.deepEqual(rm?.checks.map(({ name }) => name), ["test guarded-rm.test.ts"]);
});

test("HEY-639: a fault whose place is gone is refused, not planted as nothing", () => {
  const gone = FAULTS.filter(({ name }) => name === "unguarded rm in a brief" || name === "changed condition no test holds");
  for (const { plant } of gone) assert.throws(() => plant("other text"), /place is gone/v);
});
