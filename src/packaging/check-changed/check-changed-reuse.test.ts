/**
 * `npm run check:changed` DOES NOT RUN A TEST AGAIN WHILE NOTHING IT DEPENDS ON HAS CHANGED SINCE IT PASSED (HEY-47).
 *
 * A worker runs `check:changed` about nine times a session, and each run selects against the merge base, so every run repeated the whole branch's tests. `scripts/check-changed/test-reuse.ts` keeps a record per checkout
 * and puts the paths changed since it to `selectTests` itself, so reuse has no second notion of what a test depends on. Each case holds a small repository in memory over a folder of files (the planner's child process is in
 * `check-changed-plan.e2e.test.ts`), runs the check with a stand-in for rstest that
 * says which files it was given and which of them fail, and names what ran and what was skipped:
 *   - a test that imports a changed file at any depth, names its path, reads the tree or loads it at run time runs again although it passed;
 *   - a test that depends on nothing changed since is skipped, and the plan says so, and an edit to a note keeps every pass;
 *   - a change since the record that makes the suite fall back skips nothing, and a failed test is never skipped;
 *   - another Node version, a record that cannot be read, `--fresh` and CI skip nothing;
 *   - a run that did not finish leaves the record as it was.
 */
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { parseArguments } from "../../../scripts/check-changed/arguments.ts";
import { changedSince, type CheckPlan, mergeBaseOf, planChecksIn, planWithReuse, readTree, textsAt } from "../../../scripts/check-changed/check-plan-program.ts";
import { describePlan } from "../../../scripts/check-changed/describe-plan.ts";
import { readPlan } from "../../../scripts/check-changed/plan-child.ts";
import { planReuse } from "../../../scripts/check-changed/plan-reuse.ts";
import { suiteEnvironment } from "../../../scripts/check-changed/stages.ts";
import { changedBetween, describeReuse, hashFiles, readRecord, readReport, RECORD_FORMAT, recordPathOf, reuseDirectory, runWithReuse, SUMMARY_REPORT_ENV, writeRecord } from "../../../scripts/check-changed/test-reuse.ts";
import { fallbackReasonFor } from "../../../scripts/rstest/select-tests.ts";
import { MemoryRepository } from "../../lib/git/memory-repository.test.support.ts";
import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import { markPathOf, markRunRefused } from "../../test-host/run-refusal.ts";
import { compareCodeUnits } from "../../work-gate/code-unit-order.ts";
import { memoryPlanGit } from "../plan-git/plan-git-memory.test.support.ts";
import type { ExecuteResult, OtherRecord, Outcome, PlanSwitches, Repository, Tree } from "./check-changed-reuse.types.ts";

const NODE = "v24.0.0";
const IMPORTS = 'import { readdirSync } from "node:fs";\nimport { temporaryDirectory } from "../../lib/temporary-fixture.ts";\n';

/** A leaf with a three-hop chain above it, a test that imports the leaf directly, a test that names a data file, a tree reader, one that lists any directory, and one that shares nothing. */
const TREE: Tree = {
  ".gitignore": "node_modules/\n",
  "src/leaf.ts": "export const leaf = 1;\n",
  "src/mid.ts": 'import { leaf } from "./leaf.ts";\nexport const mid = leaf + 1;\n',
  "src/top.ts": 'import { mid } from "./mid.ts";\nexport const top = mid + 1;\n',
  "src/direct.test.ts": 'import { leaf } from "./leaf.ts";\nleaf;\n',
  "src/deep.test.ts": 'import { top } from "./top.ts";\ntop;\n',
  "src/asset.json": "{}\n",
  "src/names.test.ts": 'const asset = new URL("./asset.json", import.meta.url);\nasset;\n',
  "src/lib/tree-wide-guard.ts": "export const walk = () => [];\n",
  "src/guard.test.ts": 'import { walk } from "./lib/tree-wide-guard.ts";\nwalk;\n',
  "src/other.ts": "export const other = 1;\n",
  "src/unrelated.test.ts": 'import { other } from "./other.ts";\nother;\n',
  "plugins/x/index.ts": 'import "./step.ts";\n',
  "plugins/x/step.ts": "export const step = 1;\n",
  "src/loads.test.ts": `${IMPORTS}readdirSync(temporaryDirectory("x-"));\n`,
  "src/lib/temporary-fixture.ts": "export const temporaryDirectory = (prefix: string): string => prefix;\n",
};
const SUITE = Object.keys(TREE).filter((path) => path.endsWith(".test.ts")).toSorted(compareCodeUnits);

/** The first run of a session: change the leaf and the data file, so the leaf's importers, the test that names the data and the tree readers are selected, and run them all. */
function firstRun(): Repository {
  const repository_ = repository();
  repository_.edit("src/leaf.ts", "export const leaf = 2;\n");
  repository_.edit("src/asset.json", '{"a":1}\n');
  const plan = planAt(repository_);
  assert.deepEqual(execute(repository_.root, plan).calls, [plan.reuse?.run]);
  return repository_;
}

/** A repository of `TREE` on `main` and a `feature` branch off it, as `check:changed` runs in one. */
function repository(): Repository {
  const root = temporaryDirectory("check-changed-reuse-");
  const edit = editAt(root);
  for (const [path, text] of Object.entries(TREE)) edit(path, text);
  const history = new MemoryRepository(root);
  history.commit("base");
  history.branch("feature");
  return { root, history, git: memoryPlanGit(history), edit };
}

function editAt(root: string): Repository["edit"] {
  return (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
}

/** What a run of the check in `repository_` decided, over the tree as it is now, before it runs anything. `over` changes a switch of the run: `record` is the one on disk unless given. */
function planAt(repository_: Repository, over: PlanSwitches = {}): CheckPlan {
  const { root, git } = repository_;
  const base = mergeBaseOf(root, { base: "main", git });
  const tree = readTree(root, git);
  const plan = planChecksIn(tree, base, changedSince(root, base, git));
  const record = over.record === undefined ? readRecord(root) : over.record;
  return { ...plan, reuse: planReuse({ selection: plan.tests, tree, record, hashes: hashFiles(root, tree.present), fresh: over.fresh ?? false, env: over.env ?? {}, node: over.node ?? NODE }) };
}

/** Run `plan` in `root` with a stand-in for rstest that does what `outcome` says. Answers each call's files (empty for the whole suite) and the exit status. */
function execute(root: string, plan: CheckPlan, outcome: Outcome = {}): ExecuteResult {
  const calls: string[][] = [];
  const failing = new Set(outcome.failing);
  const run = (files: readonly string[], summaryPath: string): number | null => {
    calls.push([...files]);
    if (outcome.editsWhileRunning !== undefined) writeFileSync(join(root, outcome.editsWhileRunning.path), outcome.editsWhileRunning.text);
    if (outcome.refusedIn !== undefined) markRunRefused({ [SUMMARY_REPORT_ENV]: summaryPath }, outcome.refusedIn);
    if (outcome.killed === true) return null;
    const ran = files.length === 0 ? SUITE : files;
    if (outcome.noReport !== true) writeFileSync(summaryPath, JSON.stringify({ files: ran.map((testPath) => ({ testPath, status: failing.has(testPath) ? "fail" : "pass" })) }));
    return failing.size > 0 ? 1 : (outcome.exit ?? 0);
  };
  return { calls, status: runWithReuse({ root, selection: plan.tests, reuse: plan.reuse, run, say: () => undefined }) };
}

const FIRST_SELECTION = ["src/deep.test.ts", "src/direct.test.ts", "src/guard.test.ts", "src/names.test.ts"];

test("the first run of a session has nothing to reuse, runs the selection and leaves a record of what passed", () => {
  const { root } = firstRun();
  const record = readRecord(root);
  assert.deepEqual(record?.passed, FIRST_SELECTION);
  assert.equal(record?.format, RECORD_FORMAT);
  assert.equal(record?.node, NODE);
  assert.equal(record?.hashes["src/leaf.ts"], hashFiles(root, ["src/leaf.ts"])["src/leaf.ts"]);
  assert.ok(existsSync(recordPathOf(root)));
});

testEach("a test that depends on a file changed since the last run, however it depends on it, runs again although it passed then", [
  { name: "it imports the file through three files", edit: "src/leaf.ts", text: "export const leaf = 3;\n", reruns: ["src/deep.test.ts", "src/direct.test.ts", "src/guard.test.ts"] },
  { name: "it imports the file through two", edit: "src/mid.ts", text: 'import { leaf } from "./leaf.ts";\nexport const mid = leaf + 2;\n', reruns: ["src/deep.test.ts", "src/guard.test.ts"] },
  { name: "it names the path of the file", edit: "src/asset.json", text: '{"a":2}\n', reruns: ["src/names.test.ts"] },
  { name: "it reads the source tree and a source file was added", edit: "src/brand-new.ts", text: "export {};\n", reruns: ["src/guard.test.ts"] },
], ({ edit, text, reruns }) => {
  const repository_ = firstRun();
  repository_.edit(edit, text);
  const plan = planAt(repository_);
  assert.deepEqual(plan.reuse?.run, reruns);
  assert.deepEqual(plan.reuse?.reused, FIRST_SELECTION.filter((file) => !reruns.includes(file)));
  assert.deepEqual(execute(repository_.root, plan).calls, [reruns]);
});

test("a test loaded at run time by a built path runs again when what a plugin's entry imports changes, although it passed", () => {
  const repository_ = repository();
  repository_.edit("plugins/x/step.ts", "export const step = 2;\n");
  const first = planAt(repository_);
  assert.ok(first.reuse?.run.includes("src/loads.test.ts"), "the plugin's step selects the test that lists any directory");
  execute(repository_.root, first);
  repository_.edit("plugins/x/step.ts", "export const step = 3;\n");
  const second = planAt(repository_);
  assert.ok(second.reuse?.run.includes("src/loads.test.ts"));
  assert.deepEqual(second.reuse?.reused.includes("src/loads.test.ts"), false);
});

test("a test that passed and depends on nothing changed since is reused, and the plan says so", () => {
  const repository_ = firstRun();
  repository_.edit("src/other.ts", "export const other = 2;\n");
  const plan = planAt(repository_);
  assert.deepEqual(plan.reuse?.reused, FIRST_SELECTION.filter((file) => file !== "src/guard.test.ts" && file !== "src/unrelated.test.ts"));
  const lines = describePlan(plan, repository_.root);
  const tests = lines.find((line) => line.startsWith("tests: "));
  assert.match(tests ?? "", /^tests: \d+ of \d+: the tests that import or name a changed file \(\d+\), and the tests that read the source tree \(\d+\)$/);
  assert.ok(lines.some((line) => /^reused: 3 of 5 passed in the last run and nothing they depend on changed since; 2 to run \(--fresh runs all 5\)$/.test(line)), lines.join("\n"));
  assert.ok(lines.includes("  src/direct.test.ts: reaches leaf in src/leaf.ts (changed) (reused: passed in the last run)"), lines.join("\n"));
  assert.deepEqual(execute(repository_.root, plan).calls, [["src/guard.test.ts", "src/unrelated.test.ts"]]);
});

test("a run in which every selected test is reused runs no rstest at all, and the one after it still reuses them all", () => {
  const repository_ = firstRun();
  assert.deepEqual(execute(repository_.root, planAt(repository_)), { calls: [], status: 0 });
  const again = planAt(repository_);
  assert.deepEqual(again.reuse?.reused, FIRST_SELECTION);
  assert.deepEqual(execute(repository_.root, again), { calls: [], status: 0 });
});

test("an edit to a note no test reads keeps every pass: the next run still reuses them", () => {
  const repository_ = firstRun();
  repository_.edit("AGENTS.md", "notes\n");
  const plan = planAt(repository_);
  assert.deepEqual(plan.reuse?.reused, FIRST_SELECTION);
  assert.deepEqual(execute(repository_.root, plan).calls, []);
  assert.deepEqual(readRecord(repository_.root)?.passed, FIRST_SELECTION);
  assert.deepEqual(planAt(repository_).reuse?.run, []);
});

test("a pass is dropped when what the test depends on changed, although the test is no longer selected, and kept otherwise", () => {
  const repository_ = firstRun();
  repository_.history.restore("src/asset.json");
  const plan = planAt(repository_);
  assert.deepEqual(plan.reuse?.run, [], "the selection is now the leaf's importers and the tree reader, and the data file's change does not reach them");
  execute(repository_.root, plan);
  assert.deepEqual(readRecord(repository_.root)?.passed, ["src/deep.test.ts", "src/direct.test.ts", "src/guard.test.ts"], "the test that names the data file lost its pass");
});

testEach("a change since the last run that makes the whole suite run reuses nothing", [
  { name: "a manifest changed on the branch", change: (repository_: Repository) => repository_.edit("package.json", "{}\n"), path: "package.json" },
  { name: "a path of the test runner changed", change: (repository_: Repository) => repository_.edit("scripts/rstest/setup.ts", "export {};\n"), path: "scripts/rstest/setup.ts" },
], ({ change, path }) => {
  const repository_ = firstRun();
  change(repository_);
  const plan = planAt(repository_);
  assert.equal(plan.tests.kind, "fallback");
  assert.deepEqual(plan.reuse?.reused, []);
  assert.deepEqual(plan.reuse?.run, SUITE);
  assert.match(describeReuse(plan.reuse), new RegExp(String.raw`^reused: 0 of ${SUITE.length}: a path that makes the whole suite run changed since the last run \(.*${path.replace(".", String.raw`\.`)}`));
  assert.deepEqual(execute(repository_.root, plan).calls, [[]]);
});

test("a path that makes the suite run, changed since the last run but not since the merge base, reuses nothing and keeps no pass it did not run", () => {
  const repository_ = firstRun();
  repository_.history.restore("src/asset.json");
  repository_.history.commit("wip");
  repository_.history.checkout("main");
  repository_.edit("package.json", "{}\n");
  repository_.history.commit("main moves");
  repository_.history.checkout("feature");
  repository_.history.merge("main");
  const plan = planAt(repository_);
  assert.equal(plan.tests.kind, "selected", "the selection is against the new merge base, which holds the manifest");
  assert.deepEqual(plan.reuse?.reused, []);
  assert.match(plan.reuse?.reason ?? "", /package\.json/);
  execute(repository_.root, plan);
  assert.deepEqual(readRecord(repository_.root)?.passed, ["src/deep.test.ts", "src/direct.test.ts", "src/guard.test.ts"], "the test that names the data file was not run, so its pass is not kept");
});

test("a failed test is never reused, and the ones that passed beside it are", () => {
  const repository_ = repository();
  repository_.edit("src/leaf.ts", "export const leaf = 2;\n");
  const first = planAt(repository_);
  assert.equal(execute(repository_.root, first, { failing: ["src/direct.test.ts"] }).status, 1);
  assert.equal(readRecord(repository_.root)?.passed.includes("src/direct.test.ts"), false);
  const second = planAt(repository_);
  assert.deepEqual(second.reuse?.run, ["src/direct.test.ts"]);
  assert.ok(second.reuse?.reused.includes("src/deep.test.ts"));
  assert.deepEqual(execute(repository_.root, second, { failing: ["src/direct.test.ts"] }).calls, [["src/direct.test.ts"]]);
});

test("a test that passed and now fails when it runs again is not reused the time after", () => {
  const repository_ = firstRun();
  repository_.edit("src/leaf.ts", "export const leaf = 3;\n");
  execute(repository_.root, planAt(repository_), { failing: ["src/direct.test.ts"] });
  assert.equal(readRecord(repository_.root)?.passed.includes("src/direct.test.ts"), false);
  assert.ok(planAt(repository_).reuse?.run.includes("src/direct.test.ts"));
});

const OTHER_RECORDS: OtherRecord[] = [
  { name: "a record that is not JSON", spoil: (root) => writeFileSync(recordPathOf(root), "{not json") },
  { name: "a record of format 1, which may hold a pass of a refused file (HEY-461)", spoil: (root) => writeFileSync(recordPathOf(root), JSON.stringify({ ...readRecord(root), format: 1 })) },
  { name: "a record of another format", spoil: (root) => writeFileSync(recordPathOf(root), JSON.stringify({ ...readRecord(root), format: RECORD_FORMAT + 1 })) },
  { name: "a record with a path whose hash is not a string", spoil: (root) => writeFileSync(recordPathOf(root), JSON.stringify({ ...readRecord(root), hashes: { "src/leaf.ts": 1 } })) },
  { name: "no record", spoil: (root) => rmSync(recordPathOf(root)) },
];

testEach("a record that cannot be read reuses nothing", OTHER_RECORDS, ({ spoil }) => {
  const repository_ = firstRun();
  spoil(repository_.root);
  const plan = planAt(repository_);
  assert.deepEqual(plan.reuse?.reused, []);
  assert.deepEqual(plan.reuse?.run, FIRST_SELECTION);
});

test("another Node version reuses nothing, and says which", () => {
  const repository_ = firstRun();
  const plan = planAt(repository_, { node: "v25.0.0" });
  assert.deepEqual(plan.reuse?.reused, []);
  assert.equal(plan.reuse?.reason, `the last run used Node ${NODE}, this one v25.0.0`);
});

test("--fresh runs every selected test and still leaves the record", () => {
  const repository_ = firstRun();
  const plan = planAt(repository_, { fresh: true });
  assert.deepEqual(plan.reuse?.reused, []);
  assert.deepEqual(plan.reuse?.run, FIRST_SELECTION);
  assert.match(describeReuse(plan.reuse), /^reused: 0 of 4: --fresh; 4 to run$/);
  execute(repository_.root, plan, { failing: ["src/names.test.ts"] });
  assert.deepEqual(readRecord(repository_.root)?.passed, FIRST_SELECTION.filter((file) => file !== "src/names.test.ts"));
});

test("CI reuses nothing and leaves no record", () => {
  const repository_ = repository();
  repository_.edit("src/leaf.ts", "export const leaf = 2;\n");
  const plan = planAt(repository_, { env: { CI: "true" } });
  assert.equal(plan.reuse?.reason, "CI is set: it runs every suite");
  execute(repository_.root, plan);
  assert.equal(existsSync(recordPathOf(repository_.root)), false);
  assert.equal(planAt(repository_, { env: { CI: "false" } }).reuse?.writes, true);
});

testEach("a run that did not finish leaves the record as it was", [
  { name: "rstest was killed", outcome: { killed: true } },
  { name: "rstest left no report", outcome: { noReport: true } },
], ({ outcome }) => {
  const repository_ = firstRun();
  const before = readFileSync(recordPathOf(repository_.root), "utf8");
  repository_.edit("src/leaf.ts", "export const leaf = 3;\n");
  execute(repository_.root, planAt(repository_), outcome);
  assert.equal(readFileSync(recordPathOf(repository_.root), "utf8"), before);
  assert.equal(readdirNames(repository_.root).some((name) => name.endsWith(".tmp") || name.startsWith("summary-")), false, "no temporary file is left behind");
});

test("a run rstest fails although no file failed (a guard of the runner) adds no pass, so nothing it ran is reused after it", () => {
  const repository_ = repository();
  repository_.edit("src/leaf.ts", "export const leaf = 2;\n");
  assert.equal(execute(repository_.root, planAt(repository_), { exit: 1 }).status, 1);
  assert.deepEqual(readRecord(repository_.root)?.passed, []);
  assert.deepEqual(planAt(repository_).reuse?.reused, []);
});

testEach("a run in which a file failed and a guard refused the run records none of its passes, so the refused file runs again (HEY-461)", [
  { name: "the mark names the checkout", named: (root: string) => root },
  { name: "the mark names the checkout through a link", named: linkTo },
], ({ named }) => {
  const repository_ = repository();
  repository_.edit("src/leaf.ts", "export const leaf = 2;\n");
  execute(repository_.root, planAt(repository_), { failing: ["src/direct.test.ts"], refusedIn: named(repository_.root) });
  assert.deepEqual(readRecord(repository_.root)?.passed, []);
  assert.ok(planAt(repository_).reuse?.run.includes("src/deep.test.ts"));
});

/** A link to the folder at `root`, in a folder of its own. */
function linkTo(root: string): string {
  const link = join(temporaryDirectory("check-changed-link-"), "checkout");
  symlinkSync(root, link);
  return link;
}

test("a mark left by a run in another directory, one a test started, does not drop the checkout's passes (HEY-461)", () => {
  const repository_ = repository();
  repository_.edit("src/leaf.ts", "export const leaf = 2;\n");
  execute(repository_.root, planAt(repository_), { failing: ["src/direct.test.ts"], refusedIn: temporaryDirectory("check-changed-nested-") });
  assert.deepEqual(readRecord(repository_.root)?.passed, ["src/deep.test.ts", "src/guard.test.ts"]);
});

test("a mark an earlier process left at the path this run was given is not read as this run's (HEY-461)", () => {
  const repository_ = repository();
  repository_.edit("src/leaf.ts", "export const leaf = 2;\n");
  mkdirSync(reuseDirectory(repository_.root), { recursive: true });
  const summaryPath = join(reuseDirectory(repository_.root), `summary-${process.pid}.json`);
  markRunRefused({ [SUMMARY_REPORT_ENV]: summaryPath }, repository_.root);
  execute(repository_.root, planAt(repository_), { failing: ["src/direct.test.ts"] });
  assert.deepEqual(readRecord(repository_.root)?.passed, ["src/deep.test.ts", "src/guard.test.ts"]);
});

testEach("no mark is left after a run, finished or killed (HEY-461)", [
  { name: "it finished", outcome: { failing: ["src/direct.test.ts"] } },
  { name: "it was killed", outcome: { killed: true } },
], ({ outcome }) => {
  const repository_ = repository();
  repository_.edit("src/leaf.ts", "export const leaf = 2;\n");
  execute(repository_.root, planAt(repository_), { ...outcome, refusedIn: repository_.root });
  const summaryPath = join(reuseDirectory(repository_.root), `summary-${process.pid}.json`);
  assert.equal(existsSync(markPathOf(summaryPath)), false);
});

test("a report an earlier process left at the path this run was given is not read as this run's", () => {
  const repository_ = firstRun();
  repository_.edit("src/leaf.ts", "export const leaf = 3;\n");
  const stale = join(reuseDirectory(repository_.root), `summary-${process.pid}.json`);
  writeFileSync(stale, JSON.stringify({ files: SUITE.map((testPath) => ({ testPath, status: "pass" })) }));
  const before = readFileSync(recordPathOf(repository_.root), "utf8");
  execute(repository_.root, planAt(repository_), { noReport: true });
  assert.equal(readFileSync(recordPathOf(repository_.root), "utf8"), before);
});

test("a file edited while the tests ran leaves the record as it was, so an edit reverted afterwards cannot make a pass of one that ran on other content", () => {
  const repository_ = firstRun();
  const before = readFileSync(recordPathOf(repository_.root), "utf8");
  repository_.edit("src/leaf.ts", "export const leaf = 3;\n");
  execute(repository_.root, planAt(repository_), { editsWhileRunning: { path: "src/leaf.ts", text: "export const leaf = 4;\n" } });
  assert.equal(readFileSync(recordPathOf(repository_.root), "utf8"), before);
});

test("a file whose only change is its executable bit is a changed file", () => {
  const repository_ = repository();
  const before = hashFiles(repository_.root, ["src/leaf.ts"]);
  chmodSync(join(repository_.root, "src/leaf.ts"), 0o755);
  assert.deepEqual(changedBetween(before, hashFiles(repository_.root, ["src/leaf.ts"])), ["src/leaf.ts"]);
});

test("a first run that did not finish leaves no record", () => {
  const repository_ = repository();
  repository_.edit("src/leaf.ts", "export const leaf = 2;\n");
  execute(repository_.root, planAt(repository_), { killed: true });
  assert.equal(existsSync(recordPathOf(repository_.root)), false);
});

test("the record is written whole: to a temporary file and then renamed over the old one", () => {
  const repository_ = firstRun();
  writeRecord(repository_.root, { format: RECORD_FORMAT, node: NODE, hashes: { "src/a.ts": "x" }, passed: ["src/a.test.ts"] });
  assert.deepEqual(readRecord(repository_.root), { format: RECORD_FORMAT, node: NODE, hashes: { "src/a.ts": "x" }, passed: ["src/a.test.ts"] });
  assert.equal(readdirNames(repository_.root).some((name) => name.endsWith(".tmp")), false);
});

/** The names in the directory that holds the record of the checkout at `root`. */
const readdirNames = (root: string): string[] => readdirSync(dirname(recordPathOf(root)));

/**
 * A stand-in for rstest that passes every file it is given, and writes the pass to the summary report it is asked for.
 * @param files the files the run is given
 * @param summaryPath where the summary report goes, or null when none is asked for
 */
const passingRun = (files: readonly string[], summaryPath: string): null => {
  writeFileSync(summaryPath, JSON.stringify({ files: files.map((testPath) => ({ testPath, status: "pass" })) }));
  return null;
};

test("rstest is asked for its report at the path the run reserved, and the report path reaches the environment the suite runs in", () => {
  assert.equal(suiteEnvironment({ PATH: "/bin", npm_lifecycle_event: "x" }, "/r/summary.json")[SUMMARY_REPORT_ENV], "/r/summary.json");
  assert.equal(Object.hasOwn(suiteEnvironment({ PATH: "/bin" }), SUMMARY_REPORT_ENV), false);
  const repository_ = repository();
  repository_.edit("src/leaf.ts", "export const leaf = 2;\n");
  const asked: string[] = [];
  const plan = planAt(repository_);
  runWithReuse({ root: repository_.root, selection: plan.tests, reuse: plan.reuse, run: (_files, summaryPath) => {
    asked.push(summaryPath);
    return null;
  }, say: () => undefined });
  assert.match(asked[0] ?? "", /node_modules\/\.cache\/check-changed\/summary-\d+\.json$/);
});

testEach("a file counts as passed when its report says it passed, or that every test in it was skipped, and not otherwise", [
  { name: "pass", status: "pass", counts: true },
  { name: "skip", status: "skip", counts: true },
  { name: "todo", status: "todo", counts: true },
  { name: "fail", status: "fail", counts: false },
  { name: "something else", status: "running", counts: false },
], ({ status, counts }) => {
  assert.deepEqual(readReport(JSON.stringify({ files: [{ testPath: "src/a.test.ts", status }] })), { passed: counts ? ["src/a.test.ts"] : [], failed: counts ? 0 : 1, reported: ["src/a.test.ts"] });
});

test("a report that cannot be read has no passes", () => {
  assert.equal(readReport(""), null);
  assert.equal(readReport("{}"), null);
  assert.equal(readReport("[1,"), null);
});

test("the paths that changed since a record are the ones whose content differs, and the ones added, deleted or unreadable", () => {
  assert.deepEqual(changedBetween({ a: "1", b: "2", c: "3", d: "unreadable" }, { a: "1", b: "9", d: "unreadable", e: "5" }), ["b", "c", "d", "e"]);
});

test("the reason a changed path makes the suite run names three paths and counts the rest", () => {
  const repository_ = firstRun();
  for (const name of ["a", "b", "c", "d", "e"]) repository_.edit(`src/${name}.json`, "{}\n");
  repository_.edit("package.json", "{}\n");
  assert.match(planAt(repository_).reuse?.reason ?? "", /\(package\.json, src\/a\.json, src\/b\.json, and 3 more\)$/);
});

test("the module that reuses passes is outside scripts/rstest/, so editing it does not run the whole suite", () => {
  assert.equal(fallbackReasonFor("scripts/check-changed/test-reuse.ts"), null);
});

test("--fresh is an argument, and the others are as they were", () => {
  assert.deepEqual(parseArguments(["--fresh"]), { plan: false, base: undefined, fresh: true });
  assert.deepEqual(parseArguments(["--", "--plan", "--fresh", "--base", "origin/dev"]), { plan: true, base: "origin/dev", fresh: true });
  assert.equal(parseArguments(["--fresh", "stray"]), null);
});

const PLANNER_ENDED = { status: 0, signal: null, stdout: "{}", stderr: "" };

testEach("a planner that did not end well, or wrote no plan, fails the run and says how (HEY-389)", [
  { name: "a non-zero exit", ended: { status: 1, stderr: "boom" }, says: /exit 1\nboom/ },
  { name: "a signal", ended: { status: null, signal: "SIGKILL" as const }, says: /ended by SIGKILL/ },
  { name: "it could not start", ended: { status: null, error: new Error("spawn ENOENT") }, says: /spawn ENOENT/ },
  { name: "output that is not a plan", ended: { stdout: "{half", stderr: "why" }, says: /no plan it can read\nwhy/ },
], ({ ended, says }) => {
  assert.throws(() => readPlan({ ...PLANNER_ENDED, ...ended }), says);
});

test("a run killed after it wrote its report records no pass, because it did not finish", () => {
  const repository_ = firstRun();
  const before = readFileSync(recordPathOf(repository_.root), "utf8");
  repository_.edit("src/leaf.ts", "export const leaf = 3;\n");
  const plan = planAt(repository_);
  runWithReuse({ root: repository_.root, selection: plan.tests, reuse: plan.reuse, run: passingRun, say: () => undefined });
  assert.equal(readFileSync(recordPathOf(repository_.root), "utf8"), before);
});

test("the plan made with --fresh reuses nothing of the record the checkout holds", () => {
  const repository_ = firstRun();
  writeRecord(repository_.root, { ...present(readRecord(repository_.root), "the record the checkout holds"), node: process.version });
  const fresh = planWithReuse(repository_.root, mergeBaseOf(repository_.root, { base: "main", git: repository_.git }), { fresh: true, git: repository_.git, env: {} });
  assert.deepEqual(fresh.reuse?.reused, []);
  assert.equal(fresh.reuse?.reason, "--fresh");
});

test("what a changed module held at the base is read from the base, and a module the base lacked held nothing", () => {
  const repository_ = repository();
  repository_.edit("src/leaf.ts", "export const leaf = 9;\n");
  repository_.edit("src/added.ts", "export {};\n");
  const texts = textsAt(readTree(repository_.root, repository_.git), mergeBaseOf(repository_.root, { base: "main", git: repository_.git }), ["src/leaf.ts", "src/added.ts", "src/asset.json"]);
  assert.deepEqual([...texts], [["src/leaf.ts", TREE["src/leaf.ts"]], ["src/added.ts", null]]);
});
