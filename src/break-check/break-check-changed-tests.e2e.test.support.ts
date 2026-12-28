/** HEY-515: a made-up repository whose selector lists more than one run of unchanged tests nearer than the one the change adds or changes */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import type { Files, Runs } from "./break-check.e2e.test.types.ts";
import { assertLines, bareRepository, checked, faultsFile } from "./own-forms.e2e.test.support.ts";

/** More than one run's worth of tests, all nearer the source than the changed one. */
export const NEARER = Array.from({ length: 9 }, (_, index) => `near-${index}.mjs`);
export const FAR = "zz-far.mjs";

/** It notes in `record` which test files each run was given, and runs each. */
const runner = (record: string): string => String.raw`import { appendFileSync, writeFileSync } from "node:fs";
appendFileSync(${JSON.stringify(record)}, process.argv.slice(2).join(" ") + "\n");
const tests = [];
for (const file of process.argv.slice(2)) {
  let status = "pass";
  try { (await import("./" + file)).check?.(); } catch { status = "fail"; }
  tests.push({ testPath: file, fullName: "settles", status });
}
writeFileSync(process.env.REPORT, JSON.stringify({ tests }));`;

const SELECTOR = `const files = process.argv.slice(3);
const tests = ${JSON.stringify([...NEARER.map((test) => ({ test, distance: 1 })), { test: FAR, distance: 5 }])};
console.log(JSON.stringify({ command: [process.execPath, "runner.mjs"], bailArguments: [], reportName: "REPORT", files: Object.fromEntries(files.map((file) => [file, tests])) }));`;

const PLAIN = "export const check = () => {};\n";
export const CATCHING = `import { isOn } from "./value.ts";
export const check = () => { if (isOn() !== true) throw new Error("off"); };
`;
export const OFF = "export const isOn = (): boolean => false;\n";
export const ON = "export const isOn = (): boolean => true;\n";

/** A made-up repository with `value.ts` as `value` in its commit and `changed` over it, and the file its runner records each run in, outside every copy. */
export function recorded(value: string, changed: Files) {
  const record = join(temporaryDirectory("break-check-changed-record-"), "runs");
  const base = { "scripts/tests-reaching.ts": SELECTOR, "runner.mjs": runner(record), "value.ts": value, ...Object.fromEntries(NEARER.map((name) => [name, PLAIN])), [FAR]: PLAIN };
  const root = bareRepository(base, changed);
  const runs: Runs = () => readFileSync(record, "utf8").trim().split("\n");
  return { root, runs };
}

/** The record lies outside the copy, which a sandbox would not let a run write to. */
export const NO_SANDBOX = { canSandbox: async () => false };

export const OWN = faultsFile([["off", "value.ts", "true;", "false;"]]);

/** Run break-check in `root` with `argv`: its one fault is caught, and `runs` shows that only the changed test ran. */
export async function assertFirstAndCaught(root: string, runs: Runs, argv: readonly string[]): Promise<void> {
  const { code, report } = await checked(root, argv, NO_SANDBOX);
  assert.equal(code, 0, report);
  assertLines(report, "1 caught, 0 not caught, 0 not reached.");
  assert.deepEqual(runs(), [FAR, FAR], "the run without the fault and the one with it are of the changed test alone");
}
