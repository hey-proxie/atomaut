/**
 * `npm run check:changed` DOES NOT RUN A TEST AGAIN WHILE NOTHING IT DEPENDS ON HAS CHANGED SINCE IT PASSED (HEY-47).
 *
 * A worker runs `check:changed` about nine times a session, and each run selects against the merge base, so every run repeated the whole branch's tests. `scripts/test-reuse.ts` keeps a record per checkout
 * and puts the paths changed since it to `selectTests` itself, so reuse has no second notion of what a test depends on. Each case builds a small git repository, runs the check with a stand-in for rstest that
 * says which files it was given and which of them fail, and names what ran and what was skipped:
 *   - a test that imports a changed file at any depth, names its path, reads the tree or loads it at run time runs again although it passed;
 *   - a test that depends on nothing changed since is skipped, and the plan says so, and an edit to a note keeps every pass;
 *   - a change since the record that makes the suite fall back skips nothing, and a failed test is never skipped;
 *   - another Node version, a record that cannot be read, `--fresh` and CI skip nothing;
 *   - a run that did not finish leaves the record as it was.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { testEach } from "../lib/test-each.ts";
import { copiedRepository } from "../lib/copied-repository-fixture.ts";
import { fallbackReasonFor } from "../../scripts/rstest/select-tests.ts";
import { describePlan, main, parseArguments, planInChild, readPlan, suiteEnvironment } from "../../scripts/check-changed.ts";
import { type CheckPlan, changedSince, mergeBaseOf, planChecksIn, planWithReuse, readTree } from "../../scripts/check-plan.ts";
import { changedBetween, describeReuse, hashFiles, readReport, readRecord, recordPathOf, RECORD_FORMAT, runWithReuse, reuseDirectory, SUMMARY_REPORT_ENV, writeRecord } from "../../scripts/test-reuse.ts";
import { planReuse } from "../../scripts/plan-reuse.ts";

type Tree = Record<string, string>;

const NODE = "v24.0.0";
const IMPORTS = 'import { readdirSync } from "node:fs";\nimport { tmpDir } from "../lib/tmp-fixture.ts";\n';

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
  "src/loads.test.ts": `${IMPORTS}readdirSync(tmpDir("x-"));\n`,
  "src/lib/tmp-fixture.ts": "export const tmpDir = (prefix: string): string => prefix;\n",
};
const SUITE = Object.keys(TREE).filter((path) => path.endsWith(".test.ts")).sort();

/** The first run of a session: change the leaf and the data file, so the leaf's importers, the test that names the data and the tree readers are selected, and run them all. */
function firstRun(): Repository {
  const repo = repository();
  repo.edit("src/leaf.ts", "export const leaf = 2;\n");
  repo.edit("src/asset.json", '{"a":1}\n');
  const plan = planAt(repo.root);
  assert.deepEqual(execute(repo.root, plan).calls, [plan.reuse?.run]);
  return repo;
}

interface Repository { root: string; git: (...args: string[]) => string; edit: (path: string, text: string) => void }

/** A repository of `TREE` on `main` and a `feature` branch off it, as `check:changed` runs in one: built once, and a copy for each case. */
function repository(): Repository {
  const root = builtRepository().root;
  return { root, git: gitAt(root), edit: editAt(root) };
}

const builtRepository = copiedRepository("check-changed-reuse-", (root) => {
  const edit = editAt(root);
  for (const [path, text] of Object.entries(TREE)) edit(path, text);
  const git = gitAt(root);
  git("init", "--quiet", "--initial-branch=main");
  git("add", "-A");
  git("commit", "--quiet", "-m", "base");
  git("checkout", "--quiet", "-b", "feature");
  return { root };
});

function editAt(root: string): Repository["edit"] {
  return (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
}

function gitAt(root: string): Repository["git"] {
  const env = sandboxGitEnv({ GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" });
  return (...args) => execFileSync("git", ["-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", ...args], { cwd: root, env, encoding: "utf8" }).trim();
}

/** What a run of the check in `root` decided, over the tree as it is now, before it runs anything. `over` changes a switch of the run: `record` is the one on disk unless given. */
function planAt(root: string, over: { fresh?: boolean; env?: NodeJS.ProcessEnv; node?: string; record?: ReturnType<typeof readRecord> } = {}): CheckPlan {
  const base = mergeBaseOf(root, "main");
  const tree = readTree(root);
  const plan = planChecksIn(tree, base, changedSince(root, base));
  const record = over.record === undefined ? readRecord(root) : over.record;
  return { ...plan, reuse: planReuse({ selection: plan.tests, tree, record, hashes: hashFiles(root, tree.present), fresh: over.fresh ?? false, env: over.env ?? {}, node: over.node ?? NODE }) };
}

interface Outcome { failing?: string[]; killed?: boolean; noReport?: boolean; exit?: number; editsWhileRunning?: { path: string; text: string } }

/** Run `plan` in `root` with a stand-in for rstest that does what `outcome` says. Answers each call's files (empty for the whole suite) and the exit status. */
function execute(root: string, plan: CheckPlan, outcome: Outcome = {}): { calls: string[][]; status: number } {
  const calls: string[][] = [];
  const failing = new Set(outcome.failing);
  const run = (files: readonly string[], summaryPath: string | null): number | null => {
    calls.push([...files]);
    if (outcome.editsWhileRunning !== undefined) writeFileSync(join(root, outcome.editsWhileRunning.path), outcome.editsWhileRunning.text);
    if (outcome.killed === true) return null;
    const ran = files.length === 0 ? SUITE : files;
    if (summaryPath !== null && outcome.noReport !== true) writeFileSync(summaryPath, JSON.stringify({ files: ran.map((testPath) => ({ testPath, status: failing.has(testPath) ? "fail" : "pass" })) }));
    return failing.size > 0 ? 1 : (outcome.exit ?? 0);
  };
  return { calls, status: runWithReuse({ root, selection: plan.tests, reuse: plan.reuse, run }) };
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
  const repo = firstRun();
  repo.edit(edit, text);
  const plan = planAt(repo.root);
  assert.deepEqual(plan.reuse?.run, reruns);
  assert.deepEqual(plan.reuse?.reused, FIRST_SELECTION.filter((file) => !reruns.includes(file)));
  assert.deepEqual(execute(repo.root, plan).calls, [reruns]);
});

test("a test loaded at run time by a built path runs again when what a plugin's entry imports changes, although it passed", () => {
  const repo = repository();
  repo.edit("plugins/x/step.ts", "export const step = 2;\n");
  const first = planAt(repo.root);
  assert.ok(first.reuse?.run.includes("src/loads.test.ts"), "the plugin's step selects the test that lists any directory");
  execute(repo.root, first);
  repo.edit("plugins/x/step.ts", "export const step = 3;\n");
  const second = planAt(repo.root);
  assert.ok(second.reuse?.run.includes("src/loads.test.ts"));
  assert.deepEqual(second.reuse?.reused.includes("src/loads.test.ts"), false);
});

test("a test that passed and depends on nothing changed since is reused, and the plan says so", () => {
  const repo = firstRun();
  repo.edit("src/other.ts", "export const other = 2;\n");
  const plan = planAt(repo.root);
  assert.deepEqual(plan.reuse?.reused, FIRST_SELECTION.filter((file) => file !== "src/guard.test.ts" && file !== "src/unrelated.test.ts"));
  const lines = describePlan(plan, repo.root);
  const tests = lines.find((line) => line.startsWith("tests: "));
  assert.match(tests ?? "", /^tests: \d+ of \d+: the tests that import or name a changed file \(\d+\), and the tests that read the source tree \(\d+\)$/);
  assert.ok(lines.some((line) => /^reused: 3 of 5 passed in the last run and nothing they depend on changed since; 2 to run \(--fresh runs all 5\)$/.test(line)), lines.join("\n"));
  assert.ok(lines.includes("  src/direct.test.ts: reaches leaf in src/leaf.ts (changed) (reused: passed in the last run)"), lines.join("\n"));
  assert.deepEqual(execute(repo.root, plan).calls, [["src/guard.test.ts", "src/unrelated.test.ts"]]);
});

test("a run in which every selected test is reused runs no rstest at all, and the one after it still reuses them all", () => {
  const repo = firstRun();
  assert.deepEqual(execute(repo.root, planAt(repo.root)), { calls: [], status: 0 });
  const again = planAt(repo.root);
  assert.deepEqual(again.reuse?.reused, FIRST_SELECTION);
  assert.deepEqual(execute(repo.root, again), { calls: [], status: 0 });
});

test("an edit to a note no test reads keeps every pass: the next run still reuses them", () => {
  const repo = firstRun();
  repo.edit("AGENTS.md", "notes\n");
  const plan = planAt(repo.root);
  assert.deepEqual(plan.reuse?.reused, FIRST_SELECTION);
  assert.deepEqual(execute(repo.root, plan).calls, []);
  assert.deepEqual(readRecord(repo.root)?.passed, FIRST_SELECTION);
  assert.deepEqual(planAt(repo.root).reuse?.run, []);
});

test("a pass is dropped when what the test depends on changed, although the test is no longer selected, and kept otherwise", () => {
  const repo = firstRun();
  repo.git("checkout", "--quiet", "--", "src/asset.json");
  const plan = planAt(repo.root);
  assert.deepEqual(plan.reuse?.run, [], "the selection is now the leaf's importers and the tree reader, and the data file's change does not reach them");
  execute(repo.root, plan);
  assert.deepEqual(readRecord(repo.root)?.passed, ["src/deep.test.ts", "src/direct.test.ts", "src/guard.test.ts"], "the test that names the data file lost its pass");
});

testEach("a change since the last run that makes the whole suite run reuses nothing", [
  { name: "a manifest changed on the branch", change: (repo: Repository) => repo.edit("package.json", "{}\n"), path: "package.json" },
  { name: "a path of the test runner changed", change: (repo: Repository) => repo.edit("scripts/rstest/setup.ts", "export {};\n"), path: "scripts/rstest/setup.ts" },
], ({ change, path }) => {
  const repo = firstRun();
  change(repo);
  const plan = planAt(repo.root);
  assert.equal(plan.tests.kind, "fallback");
  assert.deepEqual(plan.reuse?.reused, []);
  assert.deepEqual(plan.reuse?.run, SUITE);
  assert.match(describeReuse(plan.reuse!), new RegExp(`^reused: 0 of ${SUITE.length}: a path that makes the whole suite run changed since the last run \\(.*${path.replace(".", "\\.")}`));
  assert.deepEqual(execute(repo.root, plan).calls, [[]]);
});

test("a path that makes the suite run, changed since the last run but not since the merge base, reuses nothing and keeps no pass it did not run", () => {
  const repo = firstRun();
  repo.git("checkout", "--quiet", "--", "src/asset.json");
  repo.git("commit", "--quiet", "-am", "wip");
  repo.git("checkout", "--quiet", "main");
  repo.edit("package.json", "{}\n");
  repo.git("add", "-A");
  repo.git("commit", "--quiet", "-m", "main moves");
  repo.git("checkout", "--quiet", "feature");
  repo.git("merge", "--quiet", "--no-edit", "main");
  const plan = planAt(repo.root);
  assert.equal(plan.tests.kind, "selected", "the selection is against the new merge base, which holds the manifest");
  assert.deepEqual(plan.reuse?.reused, []);
  assert.match(plan.reuse?.reason ?? "", /package\.json/);
  execute(repo.root, plan);
  assert.deepEqual(readRecord(repo.root)?.passed, ["src/deep.test.ts", "src/direct.test.ts", "src/guard.test.ts"], "the test that names the data file was not run, so its pass is not kept");
});

test("a failed test is never reused, and the ones that passed beside it are", () => {
  const repo = repository();
  repo.edit("src/leaf.ts", "export const leaf = 2;\n");
  const first = planAt(repo.root);
  assert.equal(execute(repo.root, first, { failing: ["src/direct.test.ts"] }).status, 1);
  assert.equal(readRecord(repo.root)?.passed.includes("src/direct.test.ts"), false);
  const second = planAt(repo.root);
  assert.deepEqual(second.reuse?.run, ["src/direct.test.ts"]);
  assert.ok(second.reuse?.reused.includes("src/deep.test.ts"));
  assert.deepEqual(execute(repo.root, second, { failing: ["src/direct.test.ts"] }).calls, [["src/direct.test.ts"]]);
});

test("a test that passed and now fails when it runs again is not reused the time after", () => {
  const repo = firstRun();
  repo.edit("src/leaf.ts", "export const leaf = 3;\n");
  execute(repo.root, planAt(repo.root), { failing: ["src/direct.test.ts"] });
  assert.equal(readRecord(repo.root)?.passed.includes("src/direct.test.ts"), false);
  assert.ok(planAt(repo.root).reuse?.run.includes("src/direct.test.ts"));
});

const OTHER_RECORDS: Array<{ name: string; spoil: (root: string) => void }> = [
  { name: "a record that is not JSON", spoil: (root) => writeFileSync(recordPathOf(root), "{not json") },
  { name: "a record of another format", spoil: (root) => writeFileSync(recordPathOf(root), JSON.stringify({ ...readRecord(root), format: RECORD_FORMAT + 1 })) },
  { name: "a record with a path whose hash is not a string", spoil: (root) => writeFileSync(recordPathOf(root), JSON.stringify({ ...readRecord(root), hashes: { "src/leaf.ts": 1 } })) },
  { name: "no record", spoil: (root) => rmSync(recordPathOf(root)) },
];

testEach("a record that cannot be read reuses nothing", OTHER_RECORDS, ({ spoil }) => {
  const repo = firstRun();
  spoil(repo.root);
  const plan = planAt(repo.root);
  assert.deepEqual(plan.reuse?.reused, []);
  assert.deepEqual(plan.reuse?.run, FIRST_SELECTION);
});

test("another Node version reuses nothing, and says which", () => {
  const repo = firstRun();
  const plan = planAt(repo.root, { node: "v25.0.0" });
  assert.deepEqual(plan.reuse?.reused, []);
  assert.equal(plan.reuse?.reason, `the last run used Node ${NODE}, this one v25.0.0`);
});

test("--fresh runs every selected test and still leaves the record", () => {
  const repo = firstRun();
  const plan = planAt(repo.root, { fresh: true });
  assert.deepEqual(plan.reuse?.reused, []);
  assert.deepEqual(plan.reuse?.run, FIRST_SELECTION);
  assert.match(describeReuse(plan.reuse!), /^reused: 0 of 4: --fresh; 4 to run$/);
  execute(repo.root, plan, { failing: ["src/names.test.ts"] });
  assert.deepEqual(readRecord(repo.root)?.passed, FIRST_SELECTION.filter((file) => file !== "src/names.test.ts"));
});

test("CI reuses nothing and leaves no record", () => {
  const repo = repository();
  repo.edit("src/leaf.ts", "export const leaf = 2;\n");
  const plan = planAt(repo.root, { env: { CI: "true" } });
  assert.equal(plan.reuse?.reason, "CI is set: it runs every suite");
  execute(repo.root, plan);
  assert.equal(existsSync(recordPathOf(repo.root)), false);
  assert.equal(planAt(repo.root, { env: { CI: "false" } }).reuse?.writes, true);
});

testEach("a run that did not finish leaves the record as it was", [
  { name: "rstest was killed", outcome: { killed: true } },
  { name: "rstest left no report", outcome: { noReport: true } },
], ({ outcome }) => {
  const repo = firstRun();
  const before = readFileSync(recordPathOf(repo.root), "utf8");
  repo.edit("src/leaf.ts", "export const leaf = 3;\n");
  execute(repo.root, planAt(repo.root), outcome);
  assert.equal(readFileSync(recordPathOf(repo.root), "utf8"), before);
  assert.equal(readdirNames(repo.root).some((name) => name.endsWith(".tmp") || name.startsWith("summary-")), false, "no temporary file is left behind");
});

test("a run rstest fails although no file failed (a guard of the runner) adds no pass, so nothing it ran is reused after it", () => {
  const repo = repository();
  repo.edit("src/leaf.ts", "export const leaf = 2;\n");
  assert.equal(execute(repo.root, planAt(repo.root), { exit: 1 }).status, 1);
  assert.deepEqual(readRecord(repo.root)?.passed, []);
  assert.deepEqual(planAt(repo.root).reuse?.reused, []);
});

test("a report an earlier process left at the path this run was given is not read as this run's", () => {
  const repo = firstRun();
  repo.edit("src/leaf.ts", "export const leaf = 3;\n");
  const stale = join(reuseDirectory(repo.root), `summary-${process.pid}.json`);
  writeFileSync(stale, JSON.stringify({ files: SUITE.map((testPath) => ({ testPath, status: "pass" })) }));
  const before = readFileSync(recordPathOf(repo.root), "utf8");
  execute(repo.root, planAt(repo.root), { noReport: true });
  assert.equal(readFileSync(recordPathOf(repo.root), "utf8"), before);
});

test("a file edited while the tests ran leaves the record as it was, so an edit reverted afterwards cannot make a pass of one that ran on other content", () => {
  const repo = firstRun();
  const before = readFileSync(recordPathOf(repo.root), "utf8");
  repo.edit("src/leaf.ts", "export const leaf = 3;\n");
  execute(repo.root, planAt(repo.root), { editsWhileRunning: { path: "src/leaf.ts", text: "export const leaf = 4;\n" } });
  assert.equal(readFileSync(recordPathOf(repo.root), "utf8"), before);
});

test("a file whose only change is its executable bit is a changed file", () => {
  const repo = repository();
  const before = hashFiles(repo.root, ["src/leaf.ts"]);
  chmodSync(join(repo.root, "src/leaf.ts"), 0o755);
  assert.deepEqual(changedBetween(before, hashFiles(repo.root, ["src/leaf.ts"])), ["src/leaf.ts"]);
});

test("a first run that did not finish leaves no record", () => {
  const repo = repository();
  repo.edit("src/leaf.ts", "export const leaf = 2;\n");
  execute(repo.root, planAt(repo.root), { killed: true });
  assert.equal(existsSync(recordPathOf(repo.root)), false);
});

test("the record is written whole: to a temporary file and then renamed over the old one", () => {
  const repo = firstRun();
  writeRecord(repo.root, { format: RECORD_FORMAT, node: NODE, hashes: { "src/a.ts": "x" }, passed: ["src/a.test.ts"] });
  assert.deepEqual(readRecord(repo.root), { format: RECORD_FORMAT, node: NODE, hashes: { "src/a.ts": "x" }, passed: ["src/a.test.ts"] });
  assert.equal(readdirNames(repo.root).some((name) => name.endsWith(".tmp")), false);
});

/** The names in the directory that holds the record of the checkout at `root`. */
const readdirNames = (root: string): string[] => execFileSync("ls", ["-A", dirname(recordPathOf(root))], { encoding: "utf8" }).split("\n").filter(Boolean);

test("rstest is asked for its report at the path the run reserved, and the report path reaches the environment the suite runs in", () => {
  assert.equal(suiteEnvironment({ PATH: "/bin", npm_lifecycle_event: "x" }, "/r/summary.json")[SUMMARY_REPORT_ENV], "/r/summary.json");
  assert.equal(SUMMARY_REPORT_ENV in suiteEnvironment({ PATH: "/bin" }), false);
  const repo = repository();
  repo.edit("src/leaf.ts", "export const leaf = 2;\n");
  const asked: Array<string | null> = [];
  const plan = planAt(repo.root);
  runWithReuse({ root: repo.root, selection: plan.tests, reuse: plan.reuse, run: (_files, summaryPath) => {
    asked.push(summaryPath);
    return null;
  } });
  assert.match(asked[0] ?? "", /node_modules\/\.cache\/check-changed\/summary-\d+\.json$/);
});

testEach("a file counts as passed when its report says it passed, or that every test in it was skipped, and not otherwise", [
  { name: "pass", status: "pass", counts: true },
  { name: "skip", status: "skip", counts: true },
  { name: "todo", status: "todo", counts: true },
  { name: "fail", status: "fail", counts: false },
  { name: "something else", status: "running", counts: false },
], ({ status, counts }) => {
  assert.deepEqual(readReport(JSON.stringify({ files: [{ testPath: "src/a.test.ts", status }] })), { passed: counts ? ["src/a.test.ts"] : [], failed: counts ? 0 : 1 });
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
  const repo = firstRun();
  for (const name of ["a", "b", "c", "d", "e"]) repo.edit(`src/${name}.json`, "{}\n");
  repo.edit("package.json", "{}\n");
  assert.match(planAt(repo.root).reuse?.reason ?? "", /\(package\.json, src\/a\.json, src\/b\.json, and 3 more\)$/);
});

test("the module that reuses passes is outside scripts/rstest/, so editing it does not run the whole suite", () => {
  assert.equal(fallbackReasonFor("scripts/test-reuse.ts"), null);
});

test("--fresh is an argument, and the others are as they were", () => {
  assert.deepEqual(parseArguments(["--fresh"]), { plan: false, base: undefined, fresh: true });
  assert.deepEqual(parseArguments(["--", "--plan", "--fresh", "--base", "origin/dev"]), { plan: true, base: "origin/dev", fresh: true });
  assert.equal(parseArguments(["--fresh", "stray"]), null);
});

testEach("the plan a child process makes is the one made in this process (HEY-389)", [
  { name: "a first run", record: false, fresh: false },
  { name: "a run with a record to reuse", record: true, fresh: false },
  { name: "a run with a record and --fresh", record: true, fresh: true },
], ({ record, fresh }) => {
  const repo = repository();
  repo.edit("src/asset.json", '{"a":1}\n');
  if (record) writeRecord(repo.root, { format: RECORD_FORMAT, node: process.version, hashes: hashFiles(repo.root, readTree(repo.root).present), passed: SUITE });
  const here = planWithReuse(repo.root, mergeBaseOf(repo.root, "main"), { fresh });
  assert.deepStrictEqual(planInChild(repo.root, { base: "main", ...(fresh ? { fresh: true as const } : {}) }), here);
});

test("a base that is not a commit fails the run with the flag that fixes it, before any stage starts (HEY-389)", async () => {
  const { root } = repository();
  await assert.rejects(main(["--base", "no-such-branch"], root), /Pass --base <ref>/);
  assert.equal(existsSync(join(root, "node_modules")), false, "no stage ran: each leaves its cache or record there");
});

test("the planner is handed a base that starts with a dash as the base it is (HEY-389)", () => {
  assert.throws(() => planInChild(repository().root, { base: "-x" }), /none of -x is a commit here\. Pass --base <ref>/);
});

test("the planner runs with the Node flags the run was started with (HEY-389)", () => {
  const { root } = repository();
  withNodeFlag("--require=/no-such-preload", () => assert.throws(() => planInChild(root, { base: "main" }), /no-such-preload/));
});

/** Run `check` as in a process that Node was started for with `flag`. */
function withNodeFlag(flag: string, check: () => void): void {
  const flags = process.execArgv;
  try {
    process.execArgv = [...flags, flag];
    check();
  } finally {
    process.execArgv = flags;
  }
}

const PLANNER_ENDED = { status: 0, signal: null, stdout: "{}", stderr: "" };

testEach("a planner that did not end well, or wrote no plan, fails the run and says how (HEY-389)", [
  { name: "a non-zero exit", ended: { status: 1, stderr: "boom" }, says: /exit 1\nboom/ },
  { name: "a signal", ended: { status: null, signal: "SIGKILL" as const }, says: /ended by SIGKILL/ },
  { name: "it could not start", ended: { status: null, error: new Error("spawn ENOENT") }, says: /spawn ENOENT/ },
  { name: "output that is not a plan", ended: { stdout: "{half", stderr: "why" }, says: /no plan it can read\nwhy/ },
], ({ ended, says }) => {
  assert.throws(() => readPlan({ ...PLANNER_ENDED, ...ended }), says);
});
