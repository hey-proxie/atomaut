// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { CENSUS_ENV, describeSpawn, summariseCensus } from "../lib/test-runs/spawn-census.ts";
import { SRC, burnCpu, withTemporaryDirectory } from "./tick-run-fixture.ts";
import type { CensusCommand, CensusPhase } from "./spawn-census.types.ts";

test("#3566: the census names a command by its basename, cuts an argument to its tail, and keeps the slowest 5 by wall", () => {
  assert.deepEqual(describeSpawn("/home/agent/.local/bin/gh", ["pr", "list"]), { cmd: "gh", line: "gh pr list", sub: "pr list" });
  assert.equal(describeSpawn("git status --short", undefined).line, "git status --short", "an execSync string is split, not taken as one name");
  const long = describeSpawn("node", [`/very/long/${"d/".repeat(40)}work-gate.ts`]);
  assert.match(long.line, /work-gate\.ts$/);
  const records = [
    { cmd: "gh", line: "gh a", ms: 5 }, { cmd: "gh", line: "gh b", ms: 900 }, { cmd: "git", line: "git c", ms: 70 },
    { cmd: "herdr", line: "herdr d", ms: 300 }, { cmd: "gh", line: "gh e", ms: 20 }, { cmd: "gh", line: "gh f", ms: 600 }, { cmd: "gh", line: "gh async", ms: null },
  ];
  const { commands, slowest } = summariseCensus(records);
  assert.deepEqual(commands.gh, { n: 5, wallMs: 1525 }, "an asynchronous spawn counts and adds no wall");
  assert.deepEqual(slowest.map((entry) => entry.line), ["gh b", "gh f", "herdr d", "git c", "gh e"]);
});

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

test("#3566: `hottest` keeps 5 by CPU and leaves out a spawn with no CPU reading (asynchronous, or `/proc` unreadable), which is not zero CPU", () => {
  const records = [
    { cmd: "gh", line: "gh a", ms: 900, cpuMs: 10 }, { cmd: "node", line: "node b", ms: 400, cpuMs: 800 }, { cmd: "git", line: "git c", ms: 70, cpuMs: 60 },
    { cmd: "herdr", line: "herdr d", ms: 300, cpuMs: 300 }, { cmd: "gh", line: "gh e", ms: 20, cpuMs: 20 }, { cmd: "gh", line: "gh f", ms: 600, cpuMs: 5 },
    { cmd: "gh", line: "gh unread", ms: 50, cpuMs: null }, { cmd: "gh", line: "gh async", ms: null },
  ];
  assert.deepEqual(summariseCensus(records).hottest.map((entry) => entry.line), ["node b", "herdr d", "git c", "gh e", "gh a"]);
});

test("#3566: a `gh` aimed by GH_REPO carries its repository, a `gh` with no aim and a non-`gh` carry none, and the summary counts reads per repository", () => {
  const aimed = describeSpawn("gh", ["pr", "list"], { env: { GH_REPO: "a11ign/agent-org" } });
  assert.equal(aimed.repo, "a11ign/agent-org");
  assert.equal("repo" in describeSpawn("gh", ["pr", "list"], { encoding: "utf8" }), false, "the control: no GH_REPO, no repo field");
  assert.equal("repo" in describeSpawn("herdr", ["agent", "list"], { env: { GH_REPO: "a11ign/agent-org" } }), false, "only `gh` is aimed by GH_REPO");
  const { ghRepos, commands } = summariseCensus([
    { ...aimed, ms: 400 }, { ...aimed, ms: 600 }, { cmd: "gh", line: "gh pr list", ms: 50 },
    { ...describeSpawn("gh", ["issue", "list"], { env: { GH_REPO: "a11ign/a11ign" } }), ms: 100 },
  ]);
  assert.deepEqual(ghRepos, { "a11ign/agent-org": { n: 2, wallMs: 1000 }, "a11ign/a11ign": { n: 1, wallMs: 100 } });
  assert.deepEqual(commands.gh, { n: 4, wallMs: 1150 }, "an unaimed gh still counts under its command");
});

test("#3566: a gh, git or herdr call is named by its SUBCOMMAND, with the numbers and flags that would make every call its own key left out", () => {
  const sub = (file: string, argv: string[]) => describeSpawn(file, argv).sub;
  assert.equal(sub("gh", ["issue", "list", "--state", "open", "--limit", "500"]), "issue list");
  assert.equal(sub("gh", ["issue", "view", "3680", "--json", "labels"]), "issue view", "an issue number is not part of the name");
  assert.equal(sub("gh", ["api", "repos/a11ign/a11ign/issues/3578/timeline", "--paginate"]), "api repos/a11ign/a11ign/issues/#/timeline", "a path keeps its shape and loses its numbers");
  assert.equal(sub("gh", ["-R", "a11ign/agent-org", "pr", "list"]), "pr list", "the value of a flag that takes one is not a subcommand");
  assert.equal(sub("git", ["-C", "/home/agent/repos/x", "-c", "core.quotepath=off", "rev-parse", "HEAD"]), "rev-parse", "git's -C and -c take a value");
  assert.equal(sub("herdr", ["agent", "list", "--json"]), "agent list");
  assert.equal(describeSpawn("git rev-list --count HEAD", undefined).sub, "rev-list", "an execSync string is split like an argv");
  assert.equal("sub" in describeSpawn("node", ["work-gate.ts"]), false, "the control: a node is named by its script in `slowest`, and has no subcommand");
  assert.equal("sub" in describeSpawn("gh", ["--version"]), false, "a call with only flags names no subcommand, rather than an empty one");
});

test("#3566: the summary counts and times each subcommand, keeps the 10 slowest, and folds the rest into `other` so the total still adds up", () => {
  const records = [
    { cmd: "gh", sub: "pr list", line: "", ms: 900 }, { cmd: "gh", sub: "pr list", line: "", ms: 700 }, { cmd: "gh", sub: "issue list", line: "", ms: 1700 },
    { cmd: "git", sub: "rev-parse", line: "", ms: 20 }, { cmd: "gh", sub: "issue view", line: "", ms: null }, { cmd: "node", line: "", ms: 5000 },
  ];
  const { subcommands } = summariseCensus(records);
  assert.deepEqual(subcommands, {
    "gh issue list": { n: 1, wallMs: 1700 }, "gh pr list": { n: 2, wallMs: 1600 }, "git rev-parse": { n: 1, wallMs: 20 }, "gh issue view": { n: 1, wallMs: 0 },
  }, "an asynchronous call counts and adds no wall, a node has no subcommand, and the slowest comes first");
  assert.deepEqual(Object.keys(subcommands), ["gh issue list", "gh pr list", "git rev-parse", "gh issue view"]);

  const many = Array.from({ length: 13 }, (_, i) => ({ cmd: "gh", sub: `api route-${i}`, line: "", ms: 100 * (i + 1) }));
  const folded = summariseCensus(many).subcommands;
  assert.equal(Object.keys(folded).length, 11, "10 kept and one `other`");
  assert.deepEqual(folded.other, { n: 3, wallMs: 100 + 200 + 300 }, "the three cheapest are the ones folded");
  assert.equal(Object.values(folded).reduce((sum, error) => sum + error.n, 0), 13, "no call is lost by folding");
});

test("#3566 slice 7: the summary splits the calls by the PHASE that started them, names a command with no subcommand by itself, and leaves an unattributed call out", () => {
  const records = [
    { cmd: "gh", sub: "issue list", line: "", ms: 900, phase: "tearDownSpares" }, { cmd: "gh", sub: "issue list", line: "", ms: 300, phase: "tearDownSpares" },
    { cmd: "systemctl", line: "", ms: 8, phase: "tearDownSpares" }, { cmd: "herdr", sub: "org agent", line: "", ms: 40, phase: "tearDownReviewers" },
    { cmd: "gh", sub: "pr list", line: "", ms: 700 }, { cmd: "node", line: "", ms: 5000 },
  ];
  const { phaseCalls, subcommands } = summariseCensus(records);
  assert.deepEqual(phaseCalls, {
    tearDownSpares: { "gh issue list": { n: 2, wallMs: 1200 }, systemctl: { n: 1, wallMs: 8 } },
    tearDownReviewers: { "herdr org agent": { n: 1, wallMs: 40 } },
  }, "a call made outside every phase (the gate's children, the wake's) is in no phase's split, never under an empty name");
  assert.equal(subcommands["gh pr list"].n, 1, "the whole-tick figure still counts every call, attributed or not");
  assert.deepEqual(summariseCensus([{ cmd: "gh", sub: "pr list", line: "", ms: 1 }]).phaseCalls, {}, "records from before the field give an empty split, not a throw");
});

test("#3566 slice 7: a phase's split keeps its 10 slowest and folds the rest into `other` so the total still adds up", () => {
  const many = Array.from({ length: 13 }, (_, i) => ({ cmd: "gh", sub: `api route-${i}`, line: "", ms: 100 * (i + 1), phase: "wake" }));
  const split = summariseCensus(many).phaseCalls.wake;
  assert.equal(Object.keys(split).length, 11, "10 kept and one `other`");
  assert.equal(Object.values(split).reduce((sum, error) => sum + error.n, 0), 13, "no call is lost by folding");
});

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
