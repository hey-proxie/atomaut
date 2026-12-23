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
import { describeMerges, describeRefs, describeSpread, main, measureMerges, measureModules, measureMustSelect, measureRefs, parseBenchArguments, quantile, spreadOf } from "../../scripts/selection-bench.ts";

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

/** `main` with three merges on it, oldest first: one touching `src/leaf.ts` (2 tests reach it), one only `src/alone.ts` (none does), and the manifest, which falls back. */
function repositoryWithMerges(): ReturnType<typeof repository> {
  const fixture = repository();
  const { git, write } = fixture;
  const merge = (name: string, files: Record<string, string>): void => {
    git("checkout", "--quiet", "-b", name, "main");
    for (const [path, text] of Object.entries(files)) write(path, text);
    git("add", "-A");
    git("commit", "--quiet", "-m", name);
    git("checkout", "--quiet", "main");
    git("merge", "--quiet", "--no-ff", "-m", `Merge ${name}`, name);
  };
  merge("wide", { "src/leaf.ts": "export const leaf = 2;\n" });
  merge("narrow", { "src/alone.ts": "export const alone = 2;\n" });
  merge("manifest", { "package.json": "{}\n" });
  return fixture;
}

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

test("the last merges of a base are replayed over the checkout's tree, newest first, and a fallback counts as the whole suite", () => {
  const { root, git } = repositoryWithMerges();
  const selections = measureMerges(root, { count: 3 });

  assert.deepEqual(selections.map(({ selected, suite, fellBack }) => ({ selected, suite, fellBack })), [
    { selected: 4, suite: 4, fellBack: true },
    { selected: 0, suite: 4, fellBack: false },
    { selected: 2, suite: 4, fellBack: false },
  ]);
  assert.deepEqual(selections.map(({ ref }) => ref), git("rev-list", "--first-parent", "--merges", "-n3", "main").split("\n").map((sha) => sha.slice(0, 9)));
  assert.equal(selections[2].line, "tests: 2 of 4: the tests that import or name a changed file (2)");
  assert.match(selections[0].line, /^tests: 4 of 4: FALLBACK, package\.json:/);
});

test("only as many merges as are asked for are replayed, and a base with fewer gives what it has", () => {
  const { root } = repositoryWithMerges();
  assert.equal(measureMerges(root, { count: 2 }).length, 2);
  assert.equal(measureMerges(root, { count: 40 }).length, 3);
});

test("skipping leaves out the newest merges", () => {
  const { root } = repositoryWithMerges();
  assert.deepEqual(measureMerges(root, { count: 3, skip: 1 }).map(({ selected }) => selected), [0, 2]);
});

test("a test CI saw fail is looked for in the selection of the change that commit brought, a merge or a branch's own head", () => {
  const { root, git } = repositoryWithMerges();
  const [manifest, , wide] = git("rev-list", "--first-parent", "--merges", "main").split("\n");
  const head = git("rev-parse", `${wide}^2`);
  const musts = [`${wide} src/direct.test.ts`, `${head} src/deep.test.ts`, `${head} src/other.test.ts`, `${manifest} src/other.test.ts`];
  assert.deepEqual(measureMustSelect(root, musts), { report: [`missed ${head}: src/other.test.ts`, "missed: 1 of 4"], missed: 1 });
});

test("the exit code of --must-select is 1 when a test is missed and 0 when none is", () => {
  const { root, git, write } = repositoryWithMerges();
  const wide = git("rev-list", "--first-parent", "--merges", "main").split("\n")[2];
  write("musts.txt", `${wide} src/direct.test.ts\n`);
  assert.equal(main(["--must-select", join(root, "musts.txt")], root), 0);
  write("musts.txt", `${wide} src/last.test.ts\n`);
  assert.equal(main(["--must-select", join(root, "musts.txt")], root), 1);
});

test("two medians are printed: over every merge with a fallback as the whole suite, and over the merges that did not fall back", () => {
  const { root } = repositoryWithMerges();
  const lines = describeMerges(measureMerges(root, { count: 3 }));

  assert.equal(lines.length, 5);
  assert.deepEqual(lines.slice(3), ["median share over 3 merges: 50.0%", "median share over the 2 that did not fall back: 0.0%"]);
});

test("a replay with every merge a fallback says there is no median without them", () => {
  const lines = describeMerges([{ ref: "abc", selected: 4, suite: 4, line: "tests: 4 of 4: FALLBACK", fellBack: true }]);
  assert.deepEqual(lines.slice(1), ["median share over 1 merges: 100.0%", "median share over the 0 that did not fall back: none"]);
});

test("a base that names no commit is refused with what to pass", () => {
  const { root } = repositoryWithMerges();
  assert.throws(() => measureMerges(root, { count: 3, base: "no-such-branch" }), /no-such-branch/);
});

testEach("the arguments are one of --refs, --merges and --must-select, --skip beside --merges, and --base beside one of them", [
  { name: "none", argv: [], expected: {} },
  { name: "refs", argv: ["--refs", "f"], expected: { refs: "f" } },
  { name: "refs and base", argv: ["--base", "dev", "--refs", "f"], expected: { base: "dev", refs: "f" } },
  { name: "merges", argv: ["--merges", "40"], expected: { merges: 40 } },
  { name: "merges and base", argv: ["--merges", "5", "--base", "dev"], expected: { merges: 5, base: "dev" } },
  { name: "refs and merges", argv: ["--refs", "f", "--merges", "5"], expected: null },
  { name: "a merges count of zero", argv: ["--merges", "0"], expected: null },
  { name: "a merges count that is not a whole number", argv: ["--merges", "2.5"], expected: null },
  { name: "a merges count that is not a number", argv: ["--merges", "many"], expected: null },
  { name: "a merges count in exponent form", argv: ["--merges", "1e1"], expected: null },
  { name: "a base alone", argv: ["--base", "dev"], expected: null },
  { name: "merges and skip", argv: ["--merges", "5", "--skip", "2"], expected: { merges: 5, skip: 2 } },
  { name: "skip without merges", argv: ["--skip", "2"], expected: null },
  { name: "a skip that is not a count", argv: ["--merges", "5", "--skip", "x"], expected: null },
  { name: "must-select", argv: ["--must-select", "f", "--base", "dev"], expected: { mustSelect: "f", base: "dev" } },
  { name: "must-select and merges", argv: ["--must-select", "f", "--merges", "5"], expected: null },
  { name: "no value", argv: ["--refs"], expected: null },
  { name: "an unknown argument", argv: ["--bogus", "x"], expected: null },
], ({ argv, expected }) => {
  assert.deepEqual(parseBenchArguments(argv), expected);
});
