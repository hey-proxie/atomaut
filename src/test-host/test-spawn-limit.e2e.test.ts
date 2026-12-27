/**
 * The count of programs a test file starts, as a run under the real setup files makes it: real starts are what it counts. The judgement over the counts is in `test-spawn-limit.test.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { canaryUnderRstest, entriesUnder, NO_ROOT_CONFIG } from "../lib/stand-ins/canary-run-fixture.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { BASE_ENV } from "./private-temporary.ts";
import { isRunRefused, markPathOf, SUMMARY_REPORT_ENV } from "./run-refusal.ts";
import { SPAWN_LIMIT_ENV } from "./test-spawn-count-preload.ts";
import { SPAWN_COUNTS_FILE, SPAWN_LIST_FILE, TEST_SPAWN_LIMIT } from "./test-spawn-limit.ts";
import type { CountedOptions, CountedRun } from "./test-spawn-limit.types.ts";

const CANARY = "canary.fixture.test.ts";
const RUN_TIMEOUT_MS = 120_000;
const ROOT = new URL("../../", import.meta.url).pathname;
const ENTRIES = { globalSetup: ["src/test-host/private-temporary.ts", "src/test-host/test-host.ts", "src/test-host/test-spawn-limit.ts"], setupFiles: ["src/test-host/test-spawn-count-setup.ts", "src/test-host/test-host-setup.ts", "src/test-host/private-temporary-setup.ts"] };

/** Start `count` programs from a canary, each a `node` that starts one of its own. */
const starts = (count: number): string => `const { execFileSync } = process.getBuiltinModule("node:child_process");
  for (let at = 0; at < ${count}; at += 1) execFileSync("true");`;

/** Every way of starting a program, one in a `node` child, with what each hands back. */
// eslint-disable-next-line unicorn/prefer-string-raw -- String.raw would keep the doubled backslashes, so the child program would compare with a literal backslash-n
const EVERY_WAY = `const cp = await import("node:child_process");
  const { promisify } = process.getBuiltinModule("node:util");
  cp.execSync("true");
  expect(cp.spawnSync("echo", ["a"], { encoding: "utf8" }).stdout).toBe("a\\n");
  expect((await promisify(cp.execFile)("echo", ["b"])).stdout).toBe("b\\n");
  expect((await promisify(cp.exec)("echo c")).stdout).toBe("c\\n");
  await new Promise((done) => cp.spawn("true").on("exit", done));
  expect(() => cp.execFileSync("false")).toThrow();
  cp.execFileSync(process.execPath, ["-e", "require('node:child_process').execFileSync('true')"]);`;
const EVERY_WAY_PROGRAMS = 8;

const options = { skip: NO_ROOT_CONFIG ?? false, timeout: RUN_TIMEOUT_MS };

test("ACCEPTANCE: every way of starting a program is counted, a child's too, and each hands back what it did uncounted", options, () => {
  const run = counted(EVERY_WAY, { listed: { files: {}, light: { [CANARY]: EVERY_WAY_PROGRAMS } } });
  assert.equal(run.status, 0, run.output);
  assert.deepEqual(run.counts(), { [CANARY]: EVERY_WAY_PROGRAMS });
});

test("ACCEPTANCE: a run fails where a file starts more than the limit, naming it, and passes where the list allows it", options, () => {
  const over = counted(starts(TEST_SPAWN_LIMIT + 1));
  assert.notEqual(over.status, 0, over.output);
  assert.match(over.output, /canary\.fixture\.test\.ts started 51 programs, and a unit test starts none \(most: true 51\)/);
  const listed = counted(starts(TEST_SPAWN_LIMIT + 1), { listed: { files: { [CANARY]: TEST_SPAWN_LIMIT + 1 } } });
  assert.equal(listed.status, 0, listed.output);
});

test("ACCEPTANCE: a unit test cannot hide a program in a shell script, or in a child without the run's NODE_OPTIONS: starting the shell or the child is counted", options, () => {
  assertRefusedForOne(`process.getBuiltinModule("node:child_process").execFileSync("sh", ["-c", "/usr/bin/env true; /usr/bin/env true"]);`);
  assertRefusedForOne(`process.getBuiltinModule("node:child_process").execFileSync(process.execPath, ["-e", "require('node:child_process').execFileSync('true')"], { env: {} });`);
});

/** A canary whose statements are `body` is refused for one program. */
function assertRefusedForOne(body: string): void {
  const run = counted(body);
  assert.notEqual(run.status, 0, run.output);
  assert.match(run.output, /canary\.fixture\.test\.ts started 1 programs, and a unit test starts none/);
}

/**
 * A run of `body` as the one test of a canary file, in a directory of its own.
 * @param body the canary test's statements
 * @param given what the run is given
 * @param given.listed the committed list the directory holds, or none
 * @param given.asked what `ATOMAUT_SPAWN_LIMIT` is set to; `1` asks for the count
 * @param given.report where the run is asked to report, or nowhere
 */
function counted(body: string, { listed, asked = "1", report = "" }: CountedOptions = {}): CountedRun {
  const directory = temporaryDirectory("spawn-limit-");
  if (listed) writeFileSync(join(directory, SPAWN_LIST_FILE), JSON.stringify(listed));
  const environment = { ...process.env, [BASE_ENV]: join(directory, "tmp"), [SPAWN_LIMIT_ENV]: asked, [SUMMARY_REPORT_ENV]: report, NODE_OPTIONS: "" };
  const run = canaryUnderRstest({ dir: directory, env: environment }, body, `include: ["*.fixture.test.ts"], globals: true, ${entriesUnder(ROOT, ENTRIES)}`);
  return { ...run, directory, counts: () => JSON.parse(readFileSync(join(directory, SPAWN_COUNTS_FILE), "utf8")) as Record<string, number> };
}

test("a run the limit refuses is marked for its own directory beside the report it was asked for, and a run it passes is not (HEY-461)", options, () => {
  const report = join(temporaryDirectory("spawn-limit-report-"), "summary.json");
  const passed = counted(starts(0), { report });
  assert.equal(passed.status, 0, passed.output);
  assert.equal(existsSync(markPathOf(report)), false);
  const refused = counted(starts(1), { report });
  assert.notEqual(refused.status, 0, refused.output);
  assert.equal(isRunRefused(report, refused.directory), true, refused.output);
});

test("CONTROL: a run that does not ask for the count makes none, so it fails on no number", options, () => {
  const run = counted(starts(TEST_SPAWN_LIMIT + 1), { asked: "" });
  assert.equal(run.status, 0, run.output);
  assert.throws(run.counts, { code: "ENOENT" });
});
