/**
 * `scripts/selection-bench.ts` MEASURES WHAT `check:changed` SELECTS WITHOUT RUNNING A TEST (HEY-54): its arithmetic, the spread over every module of a small tree changed alone, and the
 * selection for a branch read over that branch's own tree, with the checkout left as it was. It reads and writes temporary directories only.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { testEach } from "../lib/test-each.ts";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { describeRefs, describeSpread, measureModules, measureRefs, parseBenchArguments, quantile, spreadOf } from "../../scripts/selection-bench.ts";

/** A leaf two tests reach, a module one test reaches, a module none does, a fixture, and on `main`. */
const FILES: Record<string, string> = {
  "src/leaf.ts": "export const leaf = 1;\n",
  "src/mid.ts": 'import { leaf } from "./leaf.ts";\nexport const mid = leaf;\n',
  "src/alone.ts": "export const alone = 1;\n",
  "src/fixtures/shared.ts": "export const shared = 1;\n",
  "src/direct.test.ts": 'import { leaf } from "./leaf.ts";\nleaf;\n',
  "src/deep.test.ts": 'import { mid } from "./mid.ts";\nmid;\n',
  "src/other.test.ts": "export {};\n",
  "src/last.test.ts": "export {};\n",
};

function repository(): { root: string; git: (...args: string[]) => string; write: (path: string, text: string) => void } {
  const root = tmpDir("selection-bench-tree-");
  const env = sandboxGitEnv({ GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" });
  const git = (...args: string[]): string => execFileSync("git", ["-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", ...args], { cwd: root, env, encoding: "utf8" }).trim();
  const write = (path: string, text: string): void => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  for (const [path, text] of Object.entries(FILES)) write(path, text);
  git("init", "--quiet", "--initial-branch=main");
  git("add", "-A");
  git("commit", "--quiet", "-m", "base");
  return { root, git, write };
}

testEach("a quantile is the nearest rank", [
  { name: "the median of an even count", values: [4, 1, 3, 2], q: 0.5, expected: 2 },
  { name: "the median of an odd count", values: [5, 1, 3], q: 0.5, expected: 3 },
  { name: "the 90th percentile", values: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], q: 0.9, expected: 9 },
  { name: "the lowest", values: [7, 2], q: 0, expected: 2 },
], ({ values, q, expected }) => {
  assert.equal(quantile(values, q), expected);
});

test("a spread counts the changes over a fifth and over half of the suite, not those at the line", () => {
  assert.deepEqual(spreadOf([1, 2, 3, 5, 6], 10), { suite: 10, changes: 5, p25: 2, median: 3, p75: 5, p90: 6, floor: 1, overFifth: 3, overHalf: 1 });
});

test("every module is changed alone, and one that falls back is left out", () => {
  const { root } = repository();
  const spread = measureModules(root);
  assert.deepEqual(spread, { suite: 4, changes: 3, p25: 0, median: 1, p75: 2, p90: 2, floor: 0, overFifth: 2, overHalf: 0 });
  assert.deepEqual(describeSpread(spread), [
    "suite: 4 test files; 3 modules, each changed alone",
    "selected: p25 0 (0.0%), median 1 (25.0%), p75 2 (50.0%), p90 2 (50.0%)",
    "floor (the smallest selection): 0 (0.0%)",
    "modules selecting over 20% of the suite: 2; over 50%: 0",
  ]);
});

test("a ref is selected for over its own tree, a fallback counts as the whole suite, and the checkout is left as it was", () => {
  const { root, git, write } = repository();
  git("checkout", "--quiet", "-b", "adds");
  write("src/added.test.ts", 'import { mid } from "./mid.ts";\nmid;\n');
  write("src/mid.ts", 'import { leaf } from "./leaf.ts";\nexport const mid = leaf + 1;\n');
  git("add", "-A");
  git("commit", "--quiet", "-m", "a module and a new test");
  git("checkout", "--quiet", "-b", "manifest", "main");
  write("package.json", "{}\n");
  git("add", "-A");
  git("commit", "--quiet", "-m", "the manifest");
  git("checkout", "--quiet", "main");

  const selections = measureRefs(root, ["adds", "manifest"], "main");

  assert.deepEqual(selections.map(({ ref, selected, suite }) => ({ ref, selected, suite })), [{ ref: "adds", selected: 2, suite: 5 }, { ref: "manifest", selected: 4, suite: 4 }]);
  assert.equal(selections[0].line, "tests: 2 of 5: the tests that import or name a changed file (2)");
  assert.equal(describeRefs(selections).at(-1), "median share over 2 refs: 40.0%");
  assert.equal(git("branch", "--show-current"), "main");
  assert.equal(git("status", "--porcelain"), "");
});

testEach("the arguments are --refs <file>, with --base <ref> only beside it", [
  { name: "none", argv: [], expected: {} },
  { name: "refs", argv: ["--refs", "f"], expected: { refs: "f" } },
  { name: "refs and base", argv: ["--base", "dev", "--refs", "f"], expected: { base: "dev", refs: "f" } },
  { name: "a base alone", argv: ["--base", "dev"], expected: null },
  { name: "no value", argv: ["--refs"], expected: null },
  { name: "an unknown argument", argv: ["--bogus", "x"], expected: null },
], ({ argv, expected }) => {
  assert.deepEqual(parseBenchArguments(argv), expected);
});
