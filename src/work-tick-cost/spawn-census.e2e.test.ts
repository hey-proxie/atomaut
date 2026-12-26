// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/** The cases of `spawn-census.test.ts` that record real spawns, through the preload and in process. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { CENSUS_ENV, summariseCensus } from "../lib/test-runs/spawn-census.ts";
import { SRC, burnCpu, withTemporaryDirectory } from "./tick-run-fixture.ts";
import type { CensusCommand, CensusPhase } from "./spawn-census.types.ts";

test("#3566: the census records each synchronous spawn's CPU, so a busy child and a sleeping one are told apart, and `hottest` ranks by CPU", () => {
  withTemporaryDirectory("census-cpu-", (directory) => assertBusyChildIsToldFromSleepingOne(directory));
});

function assertBusyChildIsToldFromSleepingOne(directory: string): void {
  const records = assertCpuDriverRuns(directory);
  const [busy, asleep] = records.filter((record: CensusCommand) => record.cmd === "node");
  assert.ok(busy.cpuMs >= 300, `a 400 ms busy child read ${busy.cpuMs} ms of CPU`);
  assert.ok(asleep.ms >= 350 && asleep.cpuMs < asleep.ms / 2, `the control: a sleeping child waited ${asleep.ms} ms and used ${asleep.cpuMs} ms of CPU`);
  assert.deepEqual(summariseCensus(records).hottest.map((entry) => entry.cpuMs), [busy.cpuMs, asleep.cpuMs].toSorted((a, b) => b - a));
}

function assertCpuDriverRuns(directory: string) {
  const census = join(directory, "census.jsonl");
  const driver = join(directory, "driver.mjs");
  writeFileSync(driver, [
    `import { spawnSync } from "node:child_process";`,
    `spawnSync(process.execPath, ["-e", ${JSON.stringify(burnCpu(400))}]);`,
    `spawnSync(process.execPath, ["-e", "setTimeout(() => {}, 400);"]);`,
  ].join("\n"));
  const ran = spawnSync(process.execPath, [`--import=${new URL("../lib/test-runs/spawn-census.ts", import.meta.url).href}`, driver],
    { env: { ...process.env, [CENSUS_ENV]: census }, encoding: "utf8" });
  assert.equal(ran.status, 0, ran.stderr);
  return readFileSync(census, "utf8").trim().split("\n").map((line) => JSON.parse(line));
}

test("#3566 slice 7: a REAL in-process spawn is recorded with the phase set when it started, and one after the phase with none", () => {
  withTemporaryDirectory("census-phase-", (directory) => assertPhaseIsSetOnlyWhileSpawning(directory));
});

function assertPhaseIsSetOnlyWhileSpawning(directory: string): void {
  const census = join(directory, "census.jsonl");
  const driver = join(directory, "driver.mjs");
    const module = new URL("../lib/test-runs/spawn-census.ts", import.meta.url).href;
    writeFileSync(driver, `import { spawnSync } from "node:child_process";\nimport { installSpawnCensus, setCensusPhase } from ${JSON.stringify(module)};\n`
      + `installSpawnCensus(${JSON.stringify(census)});\nsetCensusPhase("tearDownSpares");\nspawnSync("git", ["--version"]);\nsetCensusPhase(undefined);\nspawnSync("git", ["--version"]);\n`);
  const ran = spawnSync(process.execPath, [driver], { env: sandboxGitEnvironment({}), encoding: "utf8" });
  assert.equal(ran.status, 0, ran.stderr);
  const records = readFileSync(census, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(records.map((record: CensusPhase) => record.phase), ["tearDownSpares", undefined]);
}

test("#3566: a REAL git spawn through the preload leaves a record with its subcommand", () => {
  withTemporaryDirectory("census-sub-", (directory) => assertRealGitSpawnNamesItsSubcommand(directory));
});

function assertRealGitSpawnNamesItsSubcommand(directory: string): void {
  const census = join(directory, "census.jsonl");
  const driver = join(directory, "driver.mjs");
  writeFileSync(driver, `import { spawnSync } from "node:child_process";\nspawnSync("git", ["-C", ${JSON.stringify(directory)}, "rev-parse", "HEAD"]);\n`);
  const ran = spawnSync(process.execPath, [`--import=${new URL("../lib/test-runs/spawn-census.ts", import.meta.url).href}`, driver],
    { env: sandboxGitEnvironment({ [CENSUS_ENV]: census }), encoding: "utf8" });
  assert.equal(ran.status, 0, ran.stderr);
  const records = readFileSync(census, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(records.find((record: CensusCommand) => record.cmd === "git")?.sub, "rev-parse");
  assert.equal(summariseCensus(records).subcommands["git rev-parse"].n, 1);
}

const PROMISIFIED_SCRIPT = [
  'const { promisify } = require("node:util"); const cp = require("node:child_process");',
  'Promise.all([promisify(cp.execFile)("echo", ["file"]), promisify(cp.exec)("echo shell")])',
  '  .then(([a, b]) => console.log(JSON.stringify([a, b]))).catch((e) => { console.error(e); process.exit(1); });',
].join("\n");

test("#3566: the census preload keeps `promisify(execFile)` and `promisify(exec)` resolving `{ stdout, stderr }`, and counts each spawn ONCE", () => {
  withTemporaryDirectory("census-promisify-", (directory) => assertPromisifiedSpawnsCountedOnce(directory));
});

function assertPromisifiedSpawnsCountedOnce(directory: string): void {
  const census = join(directory, "census.jsonl");
  const run = spawnSync(process.execPath, ["--import", join(SRC, "lib", "test-runs", "spawn-census.ts"), "-e", PROMISIFIED_SCRIPT], {
    encoding: "utf8", env: { ...process.env, [CENSUS_ENV]: census },
  });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), [{ stdout: "file\n", stderr: "" }, { stdout: "shell\n", stderr: "" }]);
  const lines = readFileSync(census, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  assert.equal(lines.filter((entry) => entry.cmd === "echo").length, 2, "each promisified spawn is counted once");
}
