// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- parses ci.yml and runs one step's own script under bash with a fake `rstest`; no network, no `gh`
/**
 * THE SUITE RUNS AS SHARDS, AND THE SHARDS ARE STILL THE WHOLE SUITE.
 *
 * `ci.yml`'s `suite` job is a matrix of shards, each running rstest's `--shard <i>/<n>`. Splitting it can go wrong in ways that stay green: a whole-tree step
 * run on every shard (four Closes checks, four leak scans) or on none, the test step skipped on some shard, a cache or an artifact the shards overwrite, `gate`
 * no longer waiting for every shard, or a file no shard runs. So, as `release-dry-run.test.ts` does:
 *   - STRUCTURE, as functions over the parsed workflow returning what is wrong, each also run on a copy with exactly that thing broken;
 *   - BEHAVIOUR, the "Every test file is run by rstest" step's own script, taken from the file and run by bash in a fixture project with a fake `rstest`
 *     whose shards are whole, then miss a file, then repeat one.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { CI, stepNamed } from "./ci-suite-shards.test.support.ts";

const FILES = ["src/a.test.ts", "src/b.test.ts", "src/c.test.mjs", "src/d.test.ts", "src/e.test.ts", "src/f/g.test.ts"];

const ROOT = temporaryDirectoryForFile("ci-suite-shards-");

/**
 * A project laid as `suite` lays it, with the six test files on disk and a fake `rstest` whose `list` prints them as the real one does (a header line, then the
 * files): all of them with no `--shard`, and for `--shard i/n` the files at positions i-1, i-1+n and so on, unless `shards` says otherwise.
 * @param name the folder under the fixture root that the project is laid in
 * @param shards the files each shard lists, by shard number, in place of the default split
 */
function fixture(name: string, shards: Record<string, string[]> | null = null): string {
  const project = join(ROOT, name);
  for (const file of FILES) {
    mkdirSync(join(project, "packages/agent-org", file, ".."), { recursive: true });
    writeFileSync(join(project, "packages/agent-org", file), "");
  }
  mkdirSync(join(project, "node_modules/.bin"), { recursive: true });
  const fake = join(project, "node_modules/.bin/rstest");
  writeFileSync(fake, `#!/usr/bin/env node
const args = process.argv.slice(2);
const files = ${JSON.stringify(FILES)};
const custom = ${JSON.stringify(shards)};
const at = args.indexOf("--shard");
if (at < 0) { console.log(""); console.log(files.join("\\n")); process.exit(0); }
const [i, n] = args[at + 1].split("/").map(Number);
const mine = custom ? custom[i] ?? [] : files.filter((_, k) => k % n === i - 1);
console.log(\`Running shard \${i} of \${n} (\${mine.length} of \${files.length} test files)\`);
console.log("");
console.log(mine.join("\\n"));
`);
  chmodSync(fake, 0o755);
  return project;
}

function runEveryFileStep(project: string, shards: number) {
  const step = stepNamed(CI, "Every test file is run by rstest");
  return spawnSync("bash", ["-e", "-c", step.run!], { cwd: project, encoding: "utf8", env: { ...process.env, SHARDS: String(shards) } });
}

test("the every-file step passes when the shards together list every file once, at the count it is given", () => {
  for (const shards of [2, 4]) {
    const result = runEveryFileStep(fixture(`whole-${shards}`), shards);
    assert.equal(result.status, 0, `${shards} shards: ${result.stdout}${result.stderr}`);
  }
});

test("the every-file step fails, naming the gap, when a file is in no shard or in two", () => {
  const missing = runEveryFileStep(fixture("missing", { 1: ["src/a.test.ts", "src/b.test.ts", "src/c.test.mjs"], 2: ["src/d.test.ts", "src/e.test.ts"] }), 2);
  assert.notEqual(missing.status, 0);
  assert.match(missing.stdout, /the shards do not list every file exactly once/);
  assert.match(missing.stdout, /src\/f\/g\.test\.ts/, "the file no shard runs is named");
  const twice = runEveryFileStep(fixture("twice", { 1: ["src/a.test.ts", "src/b.test.ts", "src/c.test.mjs"], 2: ["src/c.test.mjs", "src/d.test.ts", "src/e.test.ts", "src/f/g.test.ts"] }), 2);
  assert.notEqual(twice.status, 0);
  assert.match(twice.stdout, /the shards do not list every file exactly once/);
});
