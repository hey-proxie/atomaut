// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs rstest on a canary in a directory of its own; nothing reaches `gh`, `herdr`, `git` or the network
/**
 * A unit test file starts no program and a `*.e2e.test.ts` at most `TEST_SPAWN_LIMIT` (`test-spawn-limit.ts`): the judgement, and the count as a run under the real setup files makes it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { canaryUnderRstest, entriesUnder, NO_ROOT_CONFIG } from "../lib/canary-run-fixture.ts";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { BASE_ENV } from "./private-tmp.ts";
import { SPAWN_LIMIT_ENV } from "./test-spawn-count-preload.ts";
import { SPAWN_COUNTS_FILE, SPAWN_LIST_FILE, SPAWN_WAIT_MARGIN_PERCENT, lightLimit, LIGHT_SPAWN_ROOM, spawnProblems, TEST_SPAWN_LIMIT, withMargin } from "./test-spawn-limit.ts";
import type { CountedOptions, CountedRun, FileSpawns, SpawnList } from "./test-spawn-limit.types.ts";

const CANARY = "canary.fixture.test.ts";
const RUN_TIMEOUT_MS = 120_000;
const ROOT = new URL("../../", import.meta.url).pathname;
const ENTRIES = { globalSetup: ["src/test-host/private-tmp.ts", "src/test-host/test-host.ts", "src/test-host/test-spawn-limit.ts"], setupFiles: ["src/test-host/test-spawn-count-setup.ts", "src/test-host/test-host-setup.ts", "src/test-host/private-tmp-setup.ts"] };

const UNIT = "src/a.test.ts";
const E2E = "src/a.e2e.test.ts";
const spawned = (programs: number, command = "git rev-parse", file = UNIT): FileSpawns => ({ file, programs, commands: [[command, programs]] });
const endToEnd = (programs: number): FileSpawns => spawned(programs, "git rev-parse", E2E);
const LISTED = 100;
const ONE_PROGRAM_LIST: SpawnList = { files: {}, light: { [UNIT]: 1 } };

test("a file within the limit, or within its listed number and the margin, is not reported", () => {
  const endToEndLimit = spawnProblems([endToEnd(TEST_SPAWN_LIMIT)], { files: {} });
  assert.deepEqual(endToEndLimit, []);
  const listedWithMargin = spawnProblems([spawned(withMargin(LISTED))], { files: { "src/a.test.ts": LISTED } });
  assert.deepEqual(listedWithMargin, []);
});

test("a listed file that waits by asking again has more room, and still a limit", () => {
  const list = { files: { "src/a.test.ts": LISTED }, waits: ["src/a.test.ts"] };
  const most = withMargin(LISTED, SPAWN_WAIT_MARGIN_PERCENT);
  assert.ok(most > withMargin(LISTED));
  assert.deepEqual(spawnProblems([spawned(most)], list), []);
  assert.match(spawnProblems([spawned(most + 1)], list)[0]!, new RegExp(`its limit is ${most} `));
});

test("ACCEPTANCE: a file over its limit is named with its count, its limit, its most used commands and the helper to use", () => {
  const [unlisted] = spawnProblems([endToEnd(TEST_SPAWN_LIMIT + 1)], { files: {} });
  assert.match(unlisted!, /src\/a\.e2e\.test\.ts started 51 programs, and its limit is 50 \(most: git rev-parse 51\).*`copiedRepository` \(src\/lib\/copied-repository-fixture\.ts\)/);
  const [listed] = spawnProblems([spawned(withMargin(LISTED) + 1, "node")], { files: { "src/a.test.ts": LISTED } });
  assert.match(listed!, new RegExp(`its limit is ${withMargin(LISTED)} \\(most: node .*\`runNode\``));
});

test("NEGATIVE CONTROL: an entry that is no longer needed is reported, and one a run could still exceed the limit is not", () => {
  const [stale] = spawnProblems([spawned(0)], { files: { "src/a.test.ts": LISTED } });
  assert.match(stale!, /needs no entry any more: take it out of spawn-limits\.baseline\.json/);
  assert.deepEqual(spawnProblems([spawned(TEST_SPAWN_LIMIT)], { files: { "src/a.test.ts": LISTED } }), [], "at the limit, the margin over it is still needed");
  assert.deepEqual(spawnProblems([spawned(0)], { files: { "src/b.test.ts": LISTED }, light: { "src/c.test.ts": 3 } }), [], "an entry of a file this shard did not run is not judged");
});

test("ACCEPTANCE: a unit test file that is not listed starts no program, and the line names the two ways out", () => {
  const [refused] = spawnProblems([spawned(1)], { files: {} });
  assert.match(refused!, /src\/a\.test\.ts started 1 programs, and a unit test starts none \(most: git rev-parse 1\)\. Hand the decision its facts, or move the case that needs the real thing to a `\*\.e2e\.test\.ts`\./);
  assert.deepEqual(spawnProblems([spawned(0)], { files: {} }), []);
});

test("ACCEPTANCE: the same one program passes in a file named `*.e2e.test.ts`, which is refused over the limit", () => {
  assert.deepEqual(spawnProblems([endToEnd(1)], { files: {} }), []);
  assert.match(spawnProblems([endToEnd(TEST_SPAWN_LIMIT + 1)], { files: {} })[0]!, /its limit is 50 /);
});

test("ACCEPTANCE: a number in `light` allows itself and a retry's room, and no more", () => {
  assert.equal(lightLimit(1), 1 + LIGHT_SPAWN_ROOM);
  assert.equal(lightLimit(40), withMargin(40), "ten percent, where that is more");
  const allowed = spawned(lightLimit(1));
  assert.deepEqual(spawnProblems([allowed], ONE_PROGRAM_LIST), []);
  const over = spawned(lightLimit(1) + 1);
  assert.match(spawnProblems([over], ONE_PROGRAM_LIST)[0]!, /started 4 programs, and its limit is 3 /);
});

test("NEGATIVE CONTROL: a `light` entry of a file that starts nothing is reported, and so is a heavy entry that has become light", () => {
  const [unneeded] = spawnProblems([spawned(0)], { files: {}, light: { [UNIT]: 3 } });
  assert.match(unneeded!, /needs no entry any more: take it out of spawn-limits\.baseline\.json/);
  const [moved] = spawnProblems([spawned(3)], { files: { [UNIT]: LISTED } });
  assert.match(moved!, /too few for `files`: move its entry to `light` in spawn-limits\.baseline\.json, at 3\./);
  const [endToEndEntry] = spawnProblems([endToEnd(3)], { files: { [E2E]: LISTED } });
  assert.match(endToEndEntry!, /needs no entry any more/, "an end-to-end file needs no number under the limit");
});

/** Start `count` programs from a canary, each a `node` that starts one of its own. */
const starts = (count: number): string => `const { execFileSync } = process.getBuiltinModule("node:child_process");
  for (let at = 0; at < ${count}; at += 1) execFileSync("true");`;

/** Every way of starting a program, one in a `node` child, with what each hands back. */
const EVERY_WAY = String.raw`const cp = await import("node:child_process");
  const { promisify } = process.getBuiltinModule("node:util");
  cp.execSync("true");
  expect(cp.spawnSync("echo", ["a"], { encoding: "utf8" }).stdout).toBe("a\n");
  expect((await promisify(cp.execFile)("echo", ["b"])).stdout).toBe("b\n");
  expect((await promisify(cp.exec)("echo c")).stdout).toBe("c\n");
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
 */
function counted(body: string, { listed, asked = "1" }: CountedOptions = {}): CountedRun {
  const directory = tmpDir("spawn-limit-");
  if (listed) writeFileSync(join(directory, SPAWN_LIST_FILE), JSON.stringify(listed));
  const environment = { ...process.env, [BASE_ENV]: join(directory, "tmp"), [SPAWN_LIMIT_ENV]: asked, NODE_OPTIONS: "" };
  const run = canaryUnderRstest({ dir: directory, env: environment }, body, `include: ["*.fixture.test.ts"], globals: true, ${entriesUnder(ROOT, ENTRIES)}`);
  return { ...run, counts: () => JSON.parse(readFileSync(join(directory, SPAWN_COUNTS_FILE), "utf8")) as Record<string, number> };
}

test("CONTROL: a run that does not ask for the count makes none, so it fails on no number", options, () => {
  const run = counted(starts(TEST_SPAWN_LIMIT + 1), { asked: "" });
  assert.equal(run.status, 0, run.output);
  assert.throws(run.counts, { code: "ENOENT" });
});

test("the counts a run writes are not tracked: every check that counts rewrites them, and a commit of everything took them along (HEY-389)", () => {
  const ignored = readFileSync(new URL("../../.gitignore", import.meta.url), "utf8").split("\n");
  assert.ok(ignored.includes(`${dirname(SPAWN_COUNTS_FILE)}/`), ignored.join("\n"));
});
