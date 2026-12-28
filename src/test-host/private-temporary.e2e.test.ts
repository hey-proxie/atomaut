/**
 * The cases of `private-temporary.test.ts` that run a real rstest child over fixture files.
 * The children run under this file's own private TMPDIR through `A11Y_PRIVATE_TMP_BASE`, so the test never touches `~/.cache/atomaut/tmp`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { temporaryDirectoryForFile } from "../lib/temporary-fixture.ts";
import { BASE_ENV, LEAK_POLICY_ENV, RUN_ROOT_ENV } from "./private-temporary.ts";
import { isRunRefused, markPathOf, SUMMARY_REPORT_ENV } from "./run-refusal.ts";
import type { SharedRun, SpawnedRun } from "./private-temporary.types.ts";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SETUP = fileURLToPath(new URL("./private-temporary.ts", import.meta.url));
const FILE_SETUP = fileURLToPath(new URL("./private-temporary-setup.ts", import.meta.url));

/**
 * The nearest node_modules/.bin/rstest above the package: CI checks the tool out inside a monorepo whose node_modules is at the root, not beside src/.
 * @param from the directory to search up from
 */
function findRstest(from: string): string {
  for (let directory = from; ; directory = dirname(directory)) {
    if (existsSync(rstestIn(directory))) return rstestIn(directory);
    if (dirname(directory) === directory) throw new Error(`no node_modules/.bin/rstest in ${from} or any directory above it`);
  }
}

function rstestIn(directory: string): string {
  return join(directory, "node_modules", ".bin", "rstest");
}
const RSTEST = findRstest(REPO);

/** Made under os.tmpdir(), which is this file's private directory when the suite runs under its own config. */
const scratch = temporaryDirectoryForFile("private-tmp-");

const LEAKER = `test("leaks a directory", () => { const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
  fs.mkdirSync(path.join(os.tmpdir(), "left-behind-dir")); });`;
const TIDY = `test("makes a directory and removes it", () => { const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
  const d = path.join(os.tmpdir(), "removed-dir"); fs.mkdirSync(d); fs.rmdirSync(d); });`;
const FAILING = `test("fails after leaving a file", () => { const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
  fs.writeFileSync(path.join(os.tmpdir(), "left-by-failure"), "x"); throw new Error("this fixture fails on purpose"); });`;

const REPORT_ONLY = { [LEAK_POLICY_ENV]: "report" };


/** The one run over tidy files under the default policy, which two cases read. */
const tidy: SharedRun = {};
const tidyRun = (): SpawnedRun => (tidy.run ??= runFixture("tidy", { "tidy.fixture.test.js": TIDY }));

/**
 * Runs a real rstest child over fixture files in a directory of its own, because a teardown that "also runs on a
 * failed run" is a claim about rstest that no unit test here can make.
 * @param name the fixture directory's name
 * @param files the fixture files, by name, with their source
 * @param extraEnvironment variables added to the child's environment
 * @returns the child's status and output, and the run roots it left in its base
 */
function runFixture(name: string, files: Record<string, string>, extraEnvironment: NodeJS.ProcessEnv = {}): SpawnedRun {
  const directory = join(scratch, name);
  const base = join(directory, "base");
  mkdirSync(base, { recursive: true });
  for (const [file, body] of Object.entries(files)) writeFileSync(join(directory, file), body);
  writeFileSync(
    join(directory, "rstest.config.ts"),
    `export default { root: ${JSON.stringify(directory)}, include: ["*.fixture.test.js"], globals: true, pool: { type: "forks" },
       globalSetup: [${JSON.stringify(SETUP)}], setupFiles: [${JSON.stringify(FILE_SETUP)}] };`,
  );
  const environment: NodeJS.ProcessEnv = { ...process.env, ...extraEnvironment, [BASE_ENV]: base, RSTEST_NO_AGENT: "1" };
  Reflect.deleteProperty(environment, RUN_ROOT_ENV);
  const result = spawnSync(RSTEST, ["run", "--config", join(directory, "rstest.config.ts")], { cwd: directory, env: environment, encoding: "utf8" });
  assert.equal(result.error, undefined, `the child rstest did not start: ${result.error?.message}`);
  return { status: result.status, output: `${result.stdout}${result.stderr}`, directory, base, runs: readdirSync(base) };
}

test("POSITIVE CONTROL: a file that leaves a directory is named with the entry, and under `report` the run still passes and leaves no run root", () => {
  const run = runFixture("leaker", { "leaky.fixture.test.js": LEAKER, "tidy.fixture.test.js": TIDY }, REPORT_ONLY);
  assert.equal(run.status, 0, run.output);
  assert.match(run.output, /leaky\.fixture\.test\.js left 1 in its TMPDIR: left-behind-dir/);
  assert.match(run.output, /left-behind-dir: empty directory, modified \d+(ms|\.\ds) before the teardown/, "and says what it is and how old it was");
  assert.equal(run.output.includes("tidy.fixture.test.js left"), false, "the same kind of file with a removal is not named");
  assert.deepEqual(run.runs, [], "the run root is removed when the run ends");
});

test("a run in which a test FAILS still names the leaker and still removes the run root", () => {
  const run = runFixture("failing", { "failing.fixture.test.js": FAILING, "tidy.fixture.test.js": TIDY }, REPORT_ONLY);
  assert.notEqual(run.status, 0, "the fixture failure is the run's failure");
  assert.match(run.output, /failing\.fixture\.test\.js left 1 in its TMPDIR: left-by-failure/);
  assert.deepEqual(run.runs, []);
});

test("a run with only tidy files says nothing about TMPDIR and leaves no run root", () => {
  const run = tidyRun();
  assert.equal(run.status, 0, run.output);
  assert.equal(run.output.includes("private-tmp:"), false);
  assert.deepEqual(run.runs, []);
});

test("BY DEFAULT a leaking run is red, names the leaker, and still removes the run root; the same files tidy are green", () => {
  const leaky = runFixture("policy", { "leaky.fixture.test.js": LEAKER, "tidy.fixture.test.js": TIDY });
  assert.notEqual(leaky.status, 0, leaky.output);
  assert.match(leaky.output, /leaky\.fixture\.test\.js left 1/);
  assert.deepEqual(leaky.runs, []);
  assert.equal(tidyRun().status, 0);
});

test("a run a leak fails is marked for its own directory beside the report it was asked for, and a run it passes is not (HEY-461)", () => {
  const report = join(scratch, "summary.json");
  const asked = { [SUMMARY_REPORT_ENV]: report };
  const passed = runFixture("unmarked", { "tidy.fixture.test.js": TIDY }, asked);
  const reported = runFixture("reported", { "leaky.fixture.test.js": LEAKER }, { ...asked, ...REPORT_ONLY });
  assert.deepEqual([passed.status, reported.status], [0, 0], `${passed.output}${reported.output}`);
  assert.equal(existsSync(markPathOf(report)), false);
  const refused = runFixture("marked", { "leaky.fixture.test.js": LEAKER }, asked);
  assert.notEqual(refused.status, 0, refused.output);
  assert.equal(isRunRefused(report, refused.directory), true, refused.output);
});
