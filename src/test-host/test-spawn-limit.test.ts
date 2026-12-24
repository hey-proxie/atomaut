// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs rstest on a canary in a directory of its own; nothing reaches `gh`, `herdr`, `git` or the network
/**
 * A test file starts at most `TEST_SPAWN_LIMIT` programs (`test-spawn-limit.ts`): the judgement, and the count as a run under the real setup files makes it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { canaryUnderRstest, entriesUnder, NO_ROOT_CONFIG, type ChildRun } from "../lib/canary-run-fixture.ts";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { BASE_ENV } from "./private-tmp.ts";
import { SPAWN_LIMIT_ENV } from "./test-spawn-count-preload.ts";
import { SPAWN_COUNTS_FILE, SPAWN_LIST_FILE, SPAWN_WAIT_MARGIN_PERCENT, spawnProblems, TEST_SPAWN_LIMIT, withMargin, type FileSpawns } from "./test-spawn-limit.ts";

const CANARY = "canary.fixture.test.ts";
const RUN_TIMEOUT_MS = 120_000;
const ROOT = new URL("../../", import.meta.url).pathname;
const ENTRIES = { globalSetup: ["src/test-host/private-tmp.ts", "src/test-host/test-host.ts", "src/test-host/test-spawn-limit.ts"], setupFiles: ["src/test-host/test-spawn-count-setup.ts", "src/test-host/test-host-setup.ts", "src/test-host/private-tmp-setup.ts"] };

const spawned = (programs: number, command = "git rev-parse"): FileSpawns => ({ file: "src/a.test.ts", programs, commands: [[command, programs]] });
const LISTED = 100;

test("a file within the limit, or within its listed number and the margin, is not reported", () => {
  assert.deepEqual(spawnProblems([spawned(TEST_SPAWN_LIMIT)], { files: {} }), []);
  assert.deepEqual(spawnProblems([spawned(withMargin(LISTED))], { files: { "src/a.test.ts": LISTED } }), []);
});

test("a listed file that waits by asking again has more room, and still a limit", () => {
  const list = { files: { "src/a.test.ts": LISTED }, waits: ["src/a.test.ts"] };
  const most = withMargin(LISTED, SPAWN_WAIT_MARGIN_PERCENT);
  assert.ok(most > withMargin(LISTED));
  assert.deepEqual(spawnProblems([spawned(most)], list), []);
  assert.match(spawnProblems([spawned(most + 1)], list)[0]!, new RegExp(`its limit is ${most} `));
});

test("ACCEPTANCE: a file over its limit is named with its count, its limit, its most used commands and the helper to use", () => {
  const [unlisted] = spawnProblems([spawned(TEST_SPAWN_LIMIT + 1)], { files: {} });
  assert.match(unlisted!, /src\/a\.test\.ts started 51 programs, and its limit is 50 \(most: git rev-parse 51\).*`copiedRepository` \(src\/lib\/copied-repository-fixture\.ts\)/);
  const [listed] = spawnProblems([spawned(withMargin(LISTED) + 1, "node")], { files: { "src/a.test.ts": LISTED } });
  assert.match(listed!, new RegExp(`its limit is ${withMargin(LISTED)} \\(most: node .*\`runNode\``));
});

test("NEGATIVE CONTROL: an entry that is no longer needed is reported, and one a run could still exceed the limit is not", () => {
  const [stale] = spawnProblems([spawned(3)], { files: { "src/a.test.ts": LISTED } });
  assert.match(stale!, /needs no entry any more: take it out of spawn-limits\.baseline\.json/);
  assert.deepEqual(spawnProblems([spawned(TEST_SPAWN_LIMIT)], { files: { "src/a.test.ts": LISTED } }), [], "at the limit, the margin over it is still needed");
  assert.deepEqual(spawnProblems([spawned(3)], { files: { "src/b.test.ts": LISTED } }), [], "an entry of a file this shard did not run is not judged");
});

/** Start `count` programs from a canary, each a `node` that starts one of its own. */
const starts = (count: number): string => `const { execFileSync } = process.getBuiltinModule("node:child_process");
  for (let at = 0; at < ${count}; at += 1) execFileSync("true");`;

/** Every way of starting a program, one in a `node` child, with what each hands back. */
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

/**
 * A run of `body` as the one test of a canary file, in a directory of its own.
 * @param body the canary test's statements
 * @param given what the run is given
 * @param given.listed the committed list the directory holds, or none
 * @param given.asked what `ATOMAUT_SPAWN_LIMIT` is set to; `1` asks for the count
 */
function counted(body: string, { listed, asked = "1" }: { listed?: Record<string, number>; asked?: string } = {}): ChildRun & { counts: () => Record<string, number> } {
  const dir = tmpDir("spawn-limit-");
  if (listed) writeFileSync(join(dir, SPAWN_LIST_FILE), JSON.stringify({ files: listed }));
  const env = { ...process.env, [BASE_ENV]: join(dir, "tmp"), [SPAWN_LIMIT_ENV]: asked, NODE_OPTIONS: "" };
  const run = canaryUnderRstest({ dir, env }, body, `include: ["*.fixture.test.ts"], globals: true, ${entriesUnder(ROOT, ENTRIES)}`);
  return { ...run, counts: () => JSON.parse(readFileSync(join(dir, SPAWN_COUNTS_FILE), "utf8")) as Record<string, number> };
}

const options = { skip: NO_ROOT_CONFIG ?? false, timeout: RUN_TIMEOUT_MS };

test("ACCEPTANCE: every way of starting a program is counted, a child's too, and each hands back what it did uncounted", options, () => {
  const run = counted(EVERY_WAY);
  assert.equal(run.status, 0, run.output);
  assert.deepEqual(run.counts(), { [CANARY]: EVERY_WAY_PROGRAMS });
});

test("ACCEPTANCE: a run fails where a file starts more than the limit, naming it, and passes where the list allows it", options, () => {
  const over = counted(starts(TEST_SPAWN_LIMIT + 1));
  assert.notEqual(over.status, 0, over.output);
  assert.match(over.output, /canary\.fixture\.test\.ts started 51 programs, and its limit is 50 \(most: true 51\)/);
  const listed = counted(starts(TEST_SPAWN_LIMIT + 1), { listed: { [CANARY]: TEST_SPAWN_LIMIT + 1 } });
  assert.equal(listed.status, 0, listed.output);
});

test("CONTROL: a run that does not ask for the count makes none, so it fails on no number", options, () => {
  const run = counted(starts(TEST_SPAWN_LIMIT + 1), { asked: "" });
  assert.equal(run.status, 0, run.output);
  assert.throws(run.counts, { code: "ENOENT" });
});
