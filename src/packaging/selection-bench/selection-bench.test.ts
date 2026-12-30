/**
 * `scripts/check-changed/selection-bench.ts` MEASURES WHAT `check:changed` SELECTS WITHOUT RUNNING A TEST (HEY-54): its arithmetic, the spread over every module of a small tree changed alone, and the
 * selection for a branch read over that branch's own tree. It reads and writes temporary directories only, over a repository in memory; the checkout left as it was, which a real clone shows, is in `selection-bench.e2e.test.ts`.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { describeMerges, describeSpread, main, measureMerges, measureModules, measureMustSelect, parseBenchArguments, quantile, spreadOf } from "../../../scripts/check-changed/selection-bench-program.ts";
import { MemoryRepository } from "../../lib/git/memory-repository.test.support.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import { memoryPlanGit } from "../plan-git/plan-git-memory.test.support.ts";
import { BENCH_FILES as FILES, buildMerges } from "./selection-bench.test.support.ts";
import type { BenchRepository } from "./selection-bench.test.support.types.ts";

/** `main` with its three merges (`selection-bench.test.support.ts`), in memory. */
function repositoryWithMerges() {
  const fixture = repository();
  buildMerges(fixture);
  return fixture;
}

function repository() {
  const root = temporaryDirectory("selection-bench-tree-");
  const history = new MemoryRepository(root);
  const write = (path: string, text: string): void => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  for (const [path, text] of Object.entries(FILES)) write(path, text);
  history.commit("base");
  const acts: BenchRepository = {
    write,
    commitOn: (name, message) => (history.branch(name, "main"), history.commit(message)),
    mergeIntoMain: (name) => (history.checkout("main"), history.merge(name)),
  };
  return { root, history, git: memoryPlanGit(history), ...acts };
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
  const { root, git } = repository();
  const spread = measureModules(root, git);
  assert.deepEqual(spread, { suite: 4, changes: 3, p25: 0, median: 1, p75: 2, p90: 2, floor: 0, overFifth: 2, overHalf: 0 });
  assert.deepEqual(describeSpread(spread), [
    "suite: 4 test files; 3 modules, each changed alone",
    "selected: p25 0 (0.0%), median 1 (25.0%), p75 2 (50.0%), p90 2 (50.0%)",
    "floor (the smallest selection): 0 (0.0%)",
    "modules selecting over 20% of the suite: 2; over 50%: 0",
  ]);
});

test("the last merges of a base are replayed over the checkout's tree, newest first, and a fallback counts as the whole suite", () => {
  const { root, git } = repositoryWithMerges();
  const selections = measureMerges(root, { count: 3, git });

  assert.deepEqual(selections.map(({ selected, suite, fellBack }) => ({ selected, suite, fellBack })), [
    { selected: 4, suite: 4, fellBack: true },
    { selected: 0, suite: 4, fellBack: false },
    { selected: 2, suite: 4, fellBack: false },
  ]);
  assert.deepEqual(selections.map(({ ref }) => ref), git.merges(root, { base: "main", count: 3, skip: 0 }).map((sha) => sha.slice(0, 9)));
  assert.equal(selections[2].line, "tests: 2 of 4: the tests that import or name a changed file (2)");
  assert.match(selections[0].line, /^tests: 4 of 4: FALLBACK, package\.json:/);
});

test("only as many merges as are asked for are replayed, and a base with fewer gives what it has", () => {
  const { root, git } = repositoryWithMerges();
  assert.equal(measureMerges(root, { count: 2, git }).length, 2);
  assert.equal(measureMerges(root, { count: 40, git }).length, 3);
});

test("skipping leaves out the newest merges", () => {
  const { root, git } = repositoryWithMerges();
  assert.deepEqual(measureMerges(root, { count: 3, skip: 1, git }).map(({ selected }) => selected), [0, 2]);
});

test("a test CI saw fail is looked for in the selection of the change that commit brought, a merge or a branch's own head", () => {
  const { root, git } = repositoryWithMerges();
  const [manifest, , wide] = git.merges(root, { base: "main", count: 3, skip: 0 });
  const head = git.commitOf(root, `${wide}^2`);
  const musts = [`${wide} src/direct.test.ts`, `${head} src/deep.test.ts`, `${head} src/other.test.ts`, `${manifest} src/other.test.ts`];
  assert.deepEqual(measureMustSelect(root, musts, { git }), { report: [`missed ${head}: src/other.test.ts`, "missed: 1 of 4"], missed: 1 });
});

test("the exit code of --must-select is 1 when a test is missed and 0 when none is", () => {
  const { root, git, write } = repositoryWithMerges();
  const wide = git.merges(root, { base: "main", count: 3, skip: 0 })[2];
  write("musts.txt", `${wide} src/direct.test.ts\n`);
  assert.equal(main(["--must-select", join(root, "musts.txt")], root, git), 0);
  write("musts.txt", `${wide} src/last.test.ts\n`);
  assert.equal(main(["--must-select", join(root, "musts.txt")], root, git), 1);
});

test("two medians are printed: over every merge with a fallback as the whole suite, and over the merges that did not fall back", () => {
  const { root, git } = repositoryWithMerges();
  const lines = describeMerges(measureMerges(root, { count: 3, git }));

  assert.equal(lines.length, 5);
  assert.deepEqual(lines.slice(3), ["median share over 3 merges: 50.0%", "median share over the 2 that did not fall back: 0.0%"]);
});

test("a replay with every merge a fallback says there is no median without them", () => {
  const lines = describeMerges([{ ref: "abc", selected: 4, suite: 4, line: "tests: 4 of 4: FALLBACK", fellBack: true }]);
  assert.deepEqual(lines.slice(1), ["median share over 1 merges: 100.0%", "median share over the 0 that did not fall back: none"]);
});

test("a base that names no commit is refused with what to pass", () => {
  const { root, git } = repositoryWithMerges();
  assert.throws(() => measureMerges(root, { count: 3, base: "no-such-branch", git }), /no-such-branch/);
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
