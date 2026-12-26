// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `git ls-files` and `node --test` over this repository's own files
/** #1101: the two questions asked of the real tree and the real runner. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";

/**
 * The tool's own root. The project's checkout holds no `src/` of this tool's, and does not resolve in a worktree with no host declaration.
 * Every property swept below belongs to the files this repository tracks.
 */
const REPO = fileURLToPath(new URL("../../../", import.meta.url));

/**
 * Every `.test.*` specifier a source imports from. A test file that imports another runs that file's tests inside the importer, which inflates the counts it reports.
 * @param text the source text of one file
 */
function testFileImportsIn(text: string): string[] {
  return text.matchAll(/^\s*import\s[^;]*?from\s+"([^"]+)"/gm)
    .map(([, spec]) => spec).filter((spec) => /\.test\.(ts|mts|mjs|js)$/.test(spec)).toArray();
}

/**
 * Tracked files matching a pathspec, from git rather than a walk — the tree's own list.
 * @param pathspec the git pathspec to list, such as a glob over the test files
 */
function tracked(pathspec: string): string[] {
  return execFileSync("git", ["ls-files", pathspec],
    { cwd: REPO, encoding: "utf8", env: sandboxGitEnvironment() }).split("\n").filter(Boolean);
}

test("#1101: this file's reported test count equals what it declares", () => {
  const file = fileURLToPath(new URL("../workflow-runs/workflow-run-liveness.test.ts", import.meta.url));
  const declared = readFileSync(file, "utf8").split("\n")
    .filter((line) => line.startsWith("test(")).length;
  const { NODE_TEST_CONTEXT, ...environment } = process.env;
  void NODE_TEST_CONTEXT;
  const run = spawnSync(process.execPath,
    ["--test", "--test-reporter=tap", file],
    { encoding: "utf8", env: environment });
  const reported = /^# tests (\d+)$/m.exec(`${run.stdout}${run.stderr}`);
  assert.ok(reported, `could not read a TAP test count from the run:\n${run.stdout.slice(0, 300)}${run.stderr.slice(0, 300)}`);
  assert.equal(Number(reported[1]), declared,
    `workflow-run-liveness.test.ts declares ${declared} tests and reports ${reported[1]}. A gap means it is running somebody `
    + "else's -- which is what importing a `.test.ts` does");
});

test("#1101: NO test file imports another test file — the cause, not the symptom", () => {
  const files = tracked("src/**/*.test.ts");
  assert.ok(files.length > 200,
    `only ${files.length} tracked test files -- the ls-files scan is broken, not the tree clean`);
  const offenders = files
    .flatMap((file) => testFileImportsIn(readFileSync(join(REPO, file), "utf8"))
      .map((spec) => `${file} -> ${spec}`));
  assert.deepEqual(offenders, [],
    "these import a TEST file, so its tests run again inside the importer and every count that file "
    + "reports is inflated:\n  " + offenders.join("\n  ")
    + "\nPut the shared value in a plain module beside the tests -- `check-run-fixtures.ts` is the one "
    + "this row created, and `leak-patterns.ts` the pattern it follows.");

  const control = 'import { X } from "./other.test.ts";\nimport { Y } from "./plain.ts";\n';
  assert.deepEqual(testFileImportsIn(control), ["./other.test.ts"],
    "the predicate must FIND a test-file import and must not flag a plain one -- otherwise the sweep "
    + "above is empty by construction rather than because the tree is clean");
});
