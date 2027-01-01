import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { needsSlot, parseArguments } from "../../../scripts/check-changed/arguments.ts";
import { changedSince, mergeBaseOf } from "../../../scripts/check-changed/check-plan-program.ts";
import { describePlan } from "../../../scripts/check-changed/describe-plan.ts";
import type { PlanGit } from "../../../scripts/check-changed/plan-git.ts";
import { spawnLimitEnvironment, suiteEnvironment } from "../../../scripts/check-changed/stages.ts";
import { buildImporterMap, loadSources, readImportsOf } from "../../../scripts/rstest/import-graph.ts";
import rstestConfig from "../../../scripts/rstest/rstest.config.ts";
import { fallbackReasonFor, readsRepositoryTree, RUNNER_SETUP_FILES, selectLintScope, selectTests, SUITE_TEST_FILES, suiteTestFiles, type TestSelection } from "../../../scripts/rstest/select-tests.ts";
import { MemoryRepository } from "../../lib/git/memory-repository.test.support.ts";
import { closureOf } from "../../lib/source-reading/import-closure-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import { compareCodeUnits } from "../../work-gate/code-unit-order.ts";
import { memoryPlanGit } from "../plan-git/plan-git-memory.test.support.ts";
import { planSinceMain, repository, writeTree } from "./check-changed-checkout.test.support.ts";
import type { Checkout, Tree } from "./check-changed-checkout.test.support.types.ts";
import type { RunnerSetupConfig, SuiteIncludeConfig } from "./check-changed-selection.types.ts";

function assertSelectsNoTest(path: string): void {
  const selection = select(CHAIN, [path]);
  assert.deepEqual(selectedFiles(selection), [], path);
  assert.deepEqual(selection.kind === "selected" ? selection.unreached : [], [path]);
}

/** Select the tests for `changed` over a tree of `files`; a path in `changed` that is not in `files` is a deleted file. */
function select(files: Tree, changed: string[]): TestSelection {
  const root = writeTree(files);
  const paths = Object.keys(files).filter((path) => /\.(ts|tsx|mjs)$/.test(path));
  const sources = loadSources(root, paths);
  return selectTests({ changed, testFiles: suiteTestFiles(paths), importers: buildImporterMap(root, sources), sources });
}

const selectedFiles = (selection: TestSelection): string[] => {
  assert.equal(selection.kind, "selected", `expected a selection, got ${JSON.stringify(selection)}`);
  return selection.kind === "selected" ? selection.tests.map((entry) => entry.file) : [];
};

const CHAIN: Tree = {
  "src/leaf.ts": "export const leaf = 1;\n",
  "src/mid.ts": 'import { leaf } from "./leaf.ts";\nexport const mid = leaf + 1;\n',
  "src/top.ts": 'import { mid } from "./mid.ts";\nexport const top = mid + 1;\n',
  "src/direct.test.ts": 'import { leaf } from "./leaf.ts";\nleaf;\n',
  "src/deep.test.ts": 'import { top } from "./top.ts";\ntop;\n',
  "src/unrelated.test.ts": 'import { other } from "./other.ts";\nother;\n',
  "src/other.ts": "export const other = 1;\n",
};

test("a leaf module's change selects the tests that import it directly and the ones that reach it through any number of files, and no other", () => {
  assert.deepEqual(selectedFiles(select(CHAIN, ["src/leaf.ts"])), ["src/deep.test.ts", "src/direct.test.ts"]);
});

test("a test that reaches the leaf three hops away says through which files", () => {
  const selection = select(CHAIN, ["src/leaf.ts"]);
  assert.equal(selection.kind, "selected");
  const why = selection.kind === "selected" ? selection.tests.find((entry) => entry.file === "src/deep.test.ts")?.why : undefined;
  assert.equal(why, "imports src/leaf.ts (changed) through src/top.ts -> src/mid.ts");
});

test("a changed test file runs itself even when it imports nothing that changed", () => {
  assert.deepEqual(selectedFiles(select(CHAIN, ["src/unrelated.test.ts"])), ["src/unrelated.test.ts"]);
});

test("a test that imports a test helper is selected when the helper's own import changes", () => {
  const files: Tree = { ...CHAIN, "src/helper.test.ts": 'import { leaf } from "./leaf.ts";\nleaf;\n' };
  assert.deepEqual(selectedFiles(select(files, ["src/leaf.ts"])), ["src/deep.test.ts", "src/direct.test.ts", "src/helper.test.ts"]);
});

test("a type-only import or re-export is not an edge, a value import beside a type is, and a default import named `type` is (A11-512)", () => {
  const files: Tree = {
    "src/leaf.ts": "export type Leaf = number;\nexport const leaf = 1;\n",
    "src/types-only.ts": 'import type { Leaf } from "./leaf.ts";\nexport type Top = Leaf;\n',
    "src/reexport.ts": 'export type {\n  Leaf,\n} from "./leaf.ts";\n',
    "src/types-only.test.ts": 'import type { Top } from "./types-only.ts";\nimport "./reexport.ts";\nexport {};\n',
    "src/mixed.test.ts": 'import { type Leaf, leaf } from "./leaf.ts";\nconst x: Leaf = leaf;\nx;\n',
    "src/named-type.test.ts": 'import type from "./leaf.ts";\ntype;\n',
  };
  assert.deepEqual(selectedFiles(select(files, ["src/leaf.ts"])), ["src/mixed.test.ts", "src/named-type.test.ts"]);
});

test("every form of a type-only import or re-export is no edge (A11-512)", () => {
  const forms = ["import type { A }", "import type A", "import type $A", "import type * as A", "export type { A, B as C }", "export type *", "export type * as A"];
  const sources = Object.fromEntries(forms.map((form, at) => [`src/form${at}.ts`, `${form} from "./leaf.ts";\n`]));
  const root = writeTree({ "src/leaf.ts": "", ...sources });
  for (const [at, form] of forms.entries()) assert.deepEqual(readImportsOf(root, loadSources(root, [`src/form${at}.ts`])[0]), [], form);
});

test("a re-export below the words `import type` in JSX text, or below a type alias with no semicolon, is still an edge (HEY-128)", () => {
  const reexport = 'export { leaf } from "./leaf.ts";\n';
  const root = writeTree({ "src/leaf.ts": "", "src/view.tsx": `const v = <p>// import type names</p>\n${reexport}`, "src/alias.ts": `export type Name = string\n${reexport}` });
  for (const path of ["src/view.tsx", "src/alias.ts"]) assert.deepEqual(readImportsOf(root, loadSources(root, [path])[0]), ["src/leaf.ts"], path);
});

test("an import inside a comment is not an edge", () => {
  const files: Tree = { ...CHAIN, "src/commented.test.ts": '// import { leaf } from "./leaf.ts";\n/* import("./leaf.ts") */\nexport {};\n' };
  assert.deepEqual(selectedFiles(select(files, ["src/leaf.ts"])), ["src/deep.test.ts", "src/direct.test.ts"]);
});

test("a `/*` or a `//` inside a string does not blank the code after it, and the path it names is still an edge (HEY-54)", () => {
  const files: Tree = {
    "src/leaf.ts": "export const leaf = 1;\n",
    "src/glob.test.ts": 'const glob = "src/*.ts";\nnew URL("./leaf.ts", import.meta.url);\n/** a later comment closes what the string seemed to open */\n',
    "src/link.test.ts": 'const at = "https://example.invalid"; new URL("./leaf.ts", import.meta.url);\n',
    "src/quoted.test.ts": 'const note = "it\'s"; // "./leaf.ts"\n/* "./leaf.ts" */\n',
  };
  assert.deepEqual(selectedFiles(select(files, ["src/leaf.ts"])), ["src/glob.test.ts", "src/link.test.ts"]);
});

test("an export-from and a dynamic import are edges", () => {
  const files: Tree = {
    "src/leaf.ts": "export const leaf = 1;\n",
    "src/barrel.ts": 'export * from "./leaf.ts";\n',
    "src/barrel.test.ts": 'import { leaf } from "./barrel.ts";\nleaf;\n',
    "src/lazy.test.ts": 'const load = () => import("./leaf.ts");\nload;\n',
  };
  assert.deepEqual(selectedFiles(select(files, ["src/leaf.ts"])), ["src/barrel.test.ts", "src/lazy.test.ts"]);
});

test("an extensionless specifier and a directory's index are resolved", () => {
  const files: Tree = {
    "src/lib/index.ts": "export const lib = 1;\n",
    "src/x.mjs": "export const x = 1;\n",
    "src/a.test.ts": 'import { lib } from "./lib";\nlib;\n',
    "src/b.test.ts": 'import { x } from "./x";\nx;\n',
  };
  assert.deepEqual(selectedFiles(select(files, ["src/lib/index.ts"])), ["src/a.test.ts"]);
  assert.deepEqual(selectedFiles(select(files, ["src/x.mjs"])), ["src/b.test.ts"]);
});

test("a deleted file is found through the specifier its importers still carry", () => {
  const files: Tree = { ...CHAIN };
  delete files["src/leaf.ts"];
  assert.deepEqual(selectedFiles(select(files, ["src/leaf.ts"])), ["src/deep.test.ts", "src/direct.test.ts"]);
});

test("a test that names a changed data file's path is selected for it, and a data file nothing names falls back", () => {
  const reader: Tree = { "src/reader.test.ts": 'import { readFileSync } from "node:fs";\nreadFileSync("src/skills/note.md");\n' };
  assert.deepEqual(selectedFiles(select({ ...reader, "src/skills/note.md": "x\n" }, ["src/skills/note.md"])), ["src/reader.test.ts"]);
  const orphan = select({ ...reader, "src/skills/other.md": "x\n" }, ["src/skills/other.md"]);
  assert.equal(orphan.kind, "fallback");
});

test("a test that imports a changed test helper's data reader reaches it through the helper", () => {
  const files: Tree = {
    "src/lib/reads-note.ts": 'export const note = "src/skills/note.md";\n',
    "src/skills.test.ts": 'import { note } from "./lib/reads-note.ts";\nnote;\n',
  };
  assert.deepEqual(selectedFiles(select(files, ["src/lib/reads-note.ts"])), ["src/skills.test.ts"]);
});

test("notes, changesets and the UI package select no test and do not fall back", () => {
  for (const path of [".changeset/a-change.md", ".acceptance/a-branch.md", "docs/guide.md", "README.md", "AGENTS.md", "ui/src/page.astro"]) {
    assertSelectsNoTest(path);
  }
});

test("HEY-639: a changed page under docs/ selects the tests that list its folder, and none that reads the whole tree or lists another", () => {
  const lists = (folder: string): string => `import { readdirSync } from "node:fs";\nreaddirSync(new URL("${folder}", import.meta.url));\n`;
  const files: Tree = {
    "src/x/lists-adrs.test.ts": lists("../../docs/adr"),
    "src/x/lists-guide.test.ts": lists("../../docs/guide"),
    "src/x/lists-source.test.ts": lists("../"),
    "src/x/tracked.test.ts": 'const command = "ls-files";\ncommand;\n',
    "docs/adr/0001-a.md": "x\n",
  };
  assert.deepEqual(selectedFiles(select(files, ["docs/adr/0001-a.md"])), ["src/x/lists-adrs.test.ts"]);
  assert.deepEqual(selectedFiles(select(files, ["docs/adr/0002-deleted.md"])), ["src/x/lists-adrs.test.ts"]);
  assert.deepEqual(selectedFiles(select(files, ["notes/adr/a.md"])), []);
});

test("a test that runs or reads a file by a relative path literal, without importing it, is selected for it", () => {
  const files: Tree = {
    "src/entry.ts": "export const entry = 1;\n",
    "src/data/table.json": "{}\n",
    "src/runs-entry.test.ts": 'const url = new URL("./entry.ts", import.meta.url);\nurl;\n',
    "src/reads-table.test.ts": 'const table = new URL("./data/table.json", import.meta.url);\ntable;\n',
    "src/unrelated.test.ts": 'const other = new URL("./other.ts", import.meta.url);\nother;\n',
  };
  assert.deepEqual(selectedFiles(select(files, ["src/entry.ts"])), ["src/runs-entry.test.ts"]);
  assert.deepEqual(selectedFiles(select(files, ["src/data/table.json"])), ["src/reads-table.test.ts"]);
});

test("a file URL whose path has no `./` before it is an edge, and an address is not", () => {
  const files: Tree = {
    "src/entry.ts": "export const entry = 1;\n",
    "src/runs-entry.test.ts": 'const url = new URL("entry.ts", import.meta.url);\nurl;\n',
    "src/address.test.ts": 'const at = new URL("https://example.invalid/entry.ts", import.meta.url);\nat;\n',
    "src/word.test.ts": 'const word = "entry.ts";\nword;\n',
  };
  assert.deepEqual(selectedFiles(select(files, ["src/entry.ts"])), ["src/runs-entry.test.ts"]);
});

const TREE_READERS: Tree = {
  "src/lib/tree-wide-guard.ts": "export const walk = () => [];\n",
  "src/guard.test.ts": 'import { walk } from "./lib/tree-wide-guard.ts";\nwalk;\n',
  "src/lists.test.ts": 'import { readdirSync } from "node:fs";\nreaddirSync(".", { recursive: true });\n',
  "src/through-helper.test.ts": 'import { other } from "./helper.ts";\nother;\n',
  "src/helper.ts": 'import { walk } from "./lib/tree-wide-guard.ts";\nexport const other = walk;\n',
  "src/leaf.ts": "export const leaf = 1;\n",
  "src/direct.test.ts": 'import { leaf } from "./leaf.ts";\nleaf;\n',
};

test("a new or changed source file also selects the tests that read the whole tree, those that list a directory and those that use a tree-walking helper directly", () => {
  const brandNew = select({ ...TREE_READERS, "src/brand-new.ts": "export {};\n" }, ["src/brand-new.ts"]);
  assert.deepEqual(selectedFiles(brandNew), ["src/guard.test.ts", "src/lists.test.ts"]);
  assert.deepEqual(brandNew.kind === "selected" ? brandNew.tests.map((entry) => entry.why) : [], Array.from({ length: 2 }, () => "reads the whole tree, and src/brand-new.ts changed"));
  assert.deepEqual(selectedFiles(select(TREE_READERS, ["src/leaf.ts"])), ["src/direct.test.ts", "src/guard.test.ts", "src/lists.test.ts"]);
});

test("notes select no tree reader, and a module that only mentions a note in prose does not pull in its importers", () => {
  const files: Tree = { ...TREE_READERS, "src/prompt.ts": 'export const prompt = "read AGENTS.md first";\n', "src/uses-prompt.test.ts": 'import { prompt } from "./prompt.ts";\nprompt;\n', "src/names-note.test.ts": 'const note = "AGENTS.md";\nnote;\n' };
  assert.deepEqual(selectedFiles(select(files, ["AGENTS.md"])), ["src/names-note.test.ts"]);
});

const IMPORTS = 'import { readdirSync } from "node:fs";\nimport { fileURLToPath } from "node:url";\nimport { join } from "node:path";\n';
const HERE = "const HERE = dirname(fileURLToPath(import.meta.url));\n";
const TEMPORARY = 'import { temporaryDirectory } from "../../lib/temporary-fixture.ts";\n';

/** The program the tracked-file case names, held apart so that the case's text is not read as a start of git by this file (`git-spawn-classification.test.ts`). */
const TRACKING_PROGRAM = '"git"';

/** Does a test file at `path` with this `body` count as one that reads the repository's tree? */
const doesReadTree = (body: string, path = "src/x.test.ts"): boolean => {
  const raw = `${IMPORTS}${body}`;
  return readsRepositoryTree(loadSources(writeTree({ [path]: raw }), [path])[0]);
};

test("a listing below JSX text that holds a backtick is read in a .tsx file (HEY-128)", () => {
  assert.equal(doesReadTree('const p = <p>press ` to open</p>;\nreaddirSync("src");\n', "src/x.test.tsx"), true);
});

test("a listing below a .ts file's type assertion is read, because the assertion opens no element (HEY-128)", () => {
  assert.equal(doesReadTree('const a = <any>x;\nreaddirSync("src");\n'), true);
});

testEach("a test that lists the repository, or may, is a tree reader (HEY-54)", [
  { name: "a directory two bindings away from import.meta.url", body: `${HERE}const SRC = join(HERE, "..");\nreaddirSync(join(SRC, "work-gate"));\n` },
  { name: "a relative literal, which the process's directory roots", body: 'readdirSync("src/work-gate");\n' },
  { name: "a path of the process's directory", body: 'readdirSync(join(process.cwd(), "src"));\n' },
  { name: "the helper that answers the checkout", body: 'import { toolFile } from "./copied.ts";\nreaddirSync(toolFile("src/row-claim"));\n' },
  { name: "a root imported from a file of the repository", body: 'import { SHIPPED_DIR } from "../nowhere/units.ts";\nreaddirSync(SHIPPED_DIR);\n' },
  { name: "a root imported at run time", body: 'const { SHIPPED_DIR } = await import("../nowhere/units.ts");\nreaddirSync(SHIPPED_DIR);\n' },
  { name: "a walker's parameter, in a file that names import.meta.url", body: `${HERE}function walk(dir: string) { return readdirSync(dir); }\nwalk(HERE);\n` },
  { name: "a walker's parameter, in a file that imports a root", body: 'import { HOME_CHECKOUT } from "../nowhere/config.ts";\nconst walk = (dir: string) => readdirSync(dir);\nwalk(HOME_CHECKOUT);\n' },
  { name: "a walker's parameter with the name of a temporary directory elsewhere", body: `${TEMPORARY}${HERE}const dir = temporaryDirectory("x-");\nfunction walk(dir: string) { return readdirSync(dir); }\nwalk(HERE);\n` },
  { name: "what another file's function answers, in a file that names import.meta.url", body: `${HERE}import { checkoutOf } from "../lib/checkout.ts";\nreaddirSync(checkoutOf("x"));\n` },
  { name: "what a function of the file answers", body: `function root() { return fileURLToPath(new URL("..", import.meta.url)); }\nreaddirSync(root());\n` },
  { name: "a name a let may have moved", body: `${TEMPORARY}${HERE}let at = temporaryDirectory("x-");\nat = HERE;\nreaddirSync(at);\n` },
  { name: "a listing on the line of a URL in a string", body: `${HERE}const url = "https://example.invalid/x"; readdirSync(HERE);\n` },
  { name: "the tracked-file list", body: `execFileSync(${TRACKING_PROGRAM}, ["ls-files"]);\n` },
  { name: "a literal handed to a walker's parameter", body: 'const walk = (dir: string) => readdirSync(dir);\nwalk("src");\n' },
  { name: "a literal handed to a declared walker", body: 'function walk(dir: string) { return readdirSync(dir); }\nwalk("plugins");\n' },
  { name: "the literals a callback runs over", body: '["src", "plugins"].flatMap((dir) => readdirSync(dir));\n' },
  { name: "a parameter's default", body: `${HERE}export const walk = (dir = HERE) => readdirSync(dir);\n` },
  { name: "what a function imported at run time answers", body: `${HERE}const { checkoutOf } = await import("../lib/checkout.ts");\nreaddirSync(checkoutOf());\n` },
  { name: "what an imported function named for a root answers", body: 'import { repoRoot } from "../lib/checkout.ts";\nreaddirSync(repoRoot());\n' },
  { name: "an array filled after it was declared", body: `${HERE}const dirs: string[] = [];\ndirs.push(HERE);\nfor (const dir of dirs) readdirSync(dir);\n` },
  { name: "a path through an object with a spread", body: `${HERE}const base = { a: 1 };\nconst pick = (of: { dir: string }) => of.dir;\nreaddirSync(pick({ ...base, dir: HERE }));\n` },
  { name: "this file's own name", body: 'readdirSync(dirname(import.meta.filename));\n' },
  { name: "a member of this, in a file that names the repository", body: `${HERE}class Walker { root = HERE; walk() { return readdirSync(this.root); } }\n` },
], ({ body }) => {
  assert.equal(doesReadTree(body), true);
});

testEach("a test that lists only what it made is not a tree reader (HEY-54)", [
  { name: "a temporary directory, in a file that names import.meta.url", body: `${TEMPORARY}${HERE}const dir = temporaryDirectory("x-");\nreaddirSync(dir);\n` },
  { name: "a property of what a function of the file answers, beside a property that is the repository's", body: `${TEMPORARY}${HERE}const sandbox = () => ({ home: temporaryDirectory("x-"), script: join(HERE, "a.ts"), platform: "linux" });\nconst { home } = sandbox();\nreaddirSync(home);\nreaddirSync(sandbox().home);\n` },
  { name: "a segment imported from the repository, under a temporary directory", body: `${TEMPORARY}${HERE}import { READS_DIR } from "../reads.ts";\nreaddirSync(join(temporaryDirectory("x-"), READS_DIR));\n` },
  { name: "a segment imported at run time from the repository, under a temporary directory", body: `${TEMPORARY}${HERE}const { READS_DIR } = await import("../reads.ts");\nreaddirSync(join(temporaryDirectory("x-"), READS_DIR));\n` },
  { name: "Node's temporary directory", body: `${HERE}import { tmpdir } from "node:os";\nconst root = join(tmpdir(), "x");\nreaddirSync(join(root, "aside"));\n` },
  { name: "a walker's parameter, in a file that names no place of the repository", body: "const walk = (dir: string) => readdirSync(dir);\nwalk;\n" },
  { name: "a listing that is only text in a string", body: `${HERE}const script = "readdirSync('runs')";\nscript;\n` },
  { name: "no listing", body: `${HERE}HERE;\n` },
], ({ body }) => {
  assert.equal(doesReadTree(body), false);
});

test("a source change does not select a test that lists a temporary directory, and does select one that lists the source tree (HEY-54)", () => {
  const files: Tree = {
    ...CHAIN,
    "src/temporary.test.ts": `${IMPORTS}${TEMPORARY}const sandbox = { home: temporaryDirectory("x-") };\nreaddirSync(sandbox.home);\n`,
    "src/walks.test.ts": `${IMPORTS}${HERE}const WORK = join(HERE, "work-gate");\nreaddirSync(WORK);\n`,
  };
  assert.deepEqual(selectedFiles(select({ ...files, "src/work-gate/brand-new.ts": "export {};\n" }, ["src/work-gate/brand-new.ts"])), ["src/walks.test.ts"]);
  assert.deepEqual(selectedFiles(select({ ...files, "src/brand-new.ts": "export {};\n" }, ["src/brand-new.ts"])), []);
});

/** A tree whose one reader of temporary directories may still run what the tool loads at run time: a plugin by its entry, a host unit. */
const LOADING: Tree = {
  "plugins/x/index.ts": 'import "./step.ts";\nimport "../../src/shared.ts";\n',
  "plugins/x/step.ts": "export const step = 1;\n",
  "plugins/x/command.ts": "export const command = 1;\n",
  "src/shared.ts": "export const shared = 1;\n",
  "host/tick.service.in": "[Service]\n",
  "src/names-unit.test.ts": 'const unit = "host/tick.service.in";\nunit;\n',
  "src/loads.test.ts": `${IMPORTS}${TEMPORARY}readdirSync(temporaryDirectory("x-"));\n`,
};

testEach("a change to what is loaded at run time by a built path still selects a test that lists any directory (HEY-54)", [
  { name: "a plugin's entry", changed: "plugins/x/index.ts" },
  { name: "a module a plugin's entry imports", changed: "plugins/x/step.ts" },
  { name: "a source module only a plugin imports", changed: "src/shared.ts" },
  { name: "a host unit", changed: "host/tick.service.in" },
], ({ changed }) => {
  assert.ok(selectedFiles(select(LOADING, [changed])).includes("src/loads.test.ts"));
});

test("a plugin module that no entry reaches is not loaded at run time, so a test that lists only what it made is left out (HEY-54)", () => {
  assert.deepEqual(selectedFiles(select(LOADING, ["plugins/x/command.ts"])), []);
});

/** One fallback per case: the whole suite runs, and the output names the path and why. */
const FALLBACKS = [
  { name: "a shared fixture project", path: "src/packaging/fixtures/project-tree/package.json" },
  { name: "a shared fixture beside the install tests", path: "src/install/fixtures/host.json" },
  { name: "the rstest config", path: "scripts/rstest/rstest.config.ts" },
  { name: "the selection itself", path: "scripts/rstest/select-tests.ts" },
  { name: "the import graph", path: "scripts/rstest/import-graph.ts" },
  { name: "package.json", path: "package.json" },
  { name: "the lockfile", path: "pnpm-lock.yaml" },
  { name: "the ESLint config", path: "eslint.config.ts" },
  { name: "the TypeScript config", path: "tsconfig.json" },
  { name: "a workflow", path: ".github/workflows/ci.yml" },
  ...RUNNER_SETUP_FILES.map((path) => ({ name: `the runner's setup file ${path}`, path })),
];

testEach("a change the graph cannot follow runs the whole suite", FALLBACKS, ({ path }) => {
  const selection = select(CHAIN, ["src/leaf.ts", path]);
  assert.equal(selection.kind, "fallback");
  assert.deepEqual(selection.kind === "fallback" ? selection.fallbacks.map((fallback) => fallback.path) : [], [path]);
  assert.match(fallbackReasonFor(path) ?? "", /\S/);
});

test("the runner's setup files are the rstest config's globalSetup and setupFiles", () => {
  const config = rstestConfig as RunnerSetupConfig;
  assert.deepEqual([...RUNNER_SETUP_FILES].toSorted(compareCodeUnits), [...(config.globalSetup ?? []), ...(config.setupFiles ?? [])].toSorted(compareCodeUnits));
});

test("SUITE_TEST_FILES is the rstest config's include", () => {
  const config = rstestConfig as SuiteIncludeConfig;
  assert.deepEqual(SUITE_TEST_FILES.map(({ root, suffix }) => `${root}**/*${suffix}`).toSorted(compareCodeUnits), [...(config.include ?? [])].toSorted(compareCodeUnits));
});

test("suiteTestFiles keeps only what the rstest config's include runs", () => {
  const paths = ["src/a.test.ts", "src/b.test.mjs", "plugins/p/c.test.ts", "src/d.test.tsx", "plugins/p/e.test.mjs", "ui/src/f.test.ts", "scripts/g.test.ts", "src/h.ts"];
  assert.deepEqual(suiteTestFiles(paths), ["src/a.test.ts", "src/b.test.mjs", "plugins/p/c.test.ts"]);
});

test("a changed .test.tsx is not a selected test, because no suite runs it", () => {
  const tree = { "src/a.ts": "export const a = 1;\n", "src/a.test.ts": 'import "./a.ts";\n', "src/zz-probe.test.tsx": 'import "./a.ts";\n' };
  assert.deepEqual(selectedFiles(select(tree, ["src/zz-probe.test.tsx"])), []);
});

test("a source file that only a test imports is not a fallback, and a file under scripts/ other than the runner's is followed by the graph", () => {
  assert.equal(fallbackReasonFor("src/lib/test-each.ts"), null);
  assert.equal(fallbackReasonFor("scripts/ui-asset.ts"), null);
});

test("the lint scope is the changed files ESLint lints, and a deleted or non-source file is left out", () => {
  const existing = new Set(["src/a.ts", "ui/src/b.tsx", "ui/src/c.astro", "README.md", "ui/dist/d.ts", "docs/x.ts"]);
  const changed = ["src/a.ts", "src/deleted.ts", "ui/src/b.tsx", "ui/src/c.astro", "README.md", "ui/dist/d.ts", "docs/x.ts"];
  assert.deepEqual(selectLintScope(changed, existing), { kind: "files", files: ["src/a.ts", "ui/src/b.tsx", "ui/src/c.astro"] });
});

testEach("a change to a lint input lints the whole tree", [{ name: "the config", path: "eslint.config.ts" }, { name: "the data the config reads (A11-433)", path: "blocking-calls.baseline.json" }, { name: "the manifest", path: "package.json" }, { name: "the lockfile", path: "pnpm-lock.yaml" }], ({ path }) => {
  const scope = selectLintScope(["src/a.ts", path], new Set(["src/a.ts", path]));
  assert.equal(scope.kind, "fallback");
  assert.deepEqual(scope.kind === "fallback" ? scope.fallbacks.map((fallback) => fallback.path) : [], [path]);
});

test("a base that is not a commit is refused with the flag that fixes it", () => {
  const { root, git } = repository(CHAIN);
  assert.throws(() => mergeBaseOf(root, { base: "no-such-branch", git }), /Pass --base <ref>/);
});

/** The lines `describePlan` prints for the change in `checkout` since `main`. */
const planLines = (checkout: Checkout): string[] => describePlan(planSinceMain(checkout), checkout.root);

test("the plan for a leaf change lists the tests it will run and why, the lint scope, and the whole-program typecheck", () => {
  const checkout = repository(CHAIN);
  const { root } = checkout;
  writeFileSync(join(root, "src/leaf.ts"), "export const leaf = 2;\n");
  const lines = planLines(checkout);
  assert.match(lines[1], /^lint: 1 changed file, cache node_modules\/\.cache\/eslint\/[0-9a-f]{16}$/);
  assert.deepEqual(lines.slice(2), [
    "lint:types: 1 changed file",
    "typecheck: the whole program (tsc --noEmit, incremental in node_modules/.cache/tsc)",
    "changesets: every file in .changeset/ names this package",
    "leaks: no changed file holds a private address or a named SSH key file",
    "tests: 2 of 3: the tests that import or name a changed file (2)",
    "  src/deep.test.ts: reaches leaf in src/leaf.ts (changed)",
    "  src/direct.test.ts: reaches leaf in src/leaf.ts (changed)",
  ]);
});

/** A changed lint input falls the suite back too; a changed fixture falls the suite back and, with it, the lint (a warm cache makes the whole-tree lint cheap). */
const FALLBACK_PLANS = [
  { name: "a lint input", path: "package.json" },
  { name: "the lockfile", path: "pnpm-lock.yaml" },
  { name: "a config", path: "tsconfig.json" },
  { name: "a shared fixture", path: "src/packaging/fixtures/project-tree/README.md" },
];

testEach("the plan for a fallback says the whole suite and the whole tree run, and names the path that did it", FALLBACK_PLANS, ({ path }) => {
  const checkout = repository({ ...CHAIN, [path]: "base\n" });
  const { root } = checkout;
  writeFileSync(join(root, path), "changed\n");
  const lines = planLines(checkout);
  assert.ok(lines.includes("lint: FALLBACK, the whole tree"), lines.join("\n"));
  assert.ok(lines.includes(`tests: 3 of 3: FALLBACK, ${path}: ${fallbackReasonFor(path)}`), lines.join("\n"));
  assert.ok(lines.includes(`  ${path}: ${fallbackReasonFor(path)}`), lines.join("\n"));
});

test("a fallback with more than one path names the first on its line and counts the others", () => {
  const checkout = repository({ ...CHAIN, "package.json": "{}\n", "pnpm-lock.yaml": "base\n", "tsconfig.json": "{}\n" });
  const { root } = checkout;
  for (const path of ["package.json", "pnpm-lock.yaml", "tsconfig.json"]) writeFileSync(join(root, path), "changed\n");
  assert.ok(planLines(checkout).includes(`tests: 3 of 3: FALLBACK, package.json: ${fallbackReasonFor("package.json")} (+2 more)`));
});

test("the plan counts the tests the tree-reader rule added apart from the ones that import the change", () => {
  const checkout = repository(TREE_READERS);
  const { root } = checkout;
  writeFileSync(join(root, "src/leaf.ts"), "export const leaf = 2;\n");
  assert.ok(planLines(checkout).includes("tests: 3 of 4: the tests that import or name a changed file (1), and the tests that read the source tree (2)"), planLines(checkout).join("\n"));
});

test("the plan for a change no test imports or names says 0 of the suite", () => {
  const checkout = repository(CHAIN);
  const { root } = checkout;
  writeFileSync(join(root, "AGENTS.md"), "notes\n");
  assert.ok(planLines(checkout).includes("tests: 0 of 3: no test imports or names a changed file"), planLines(checkout).join("\n"));
});

test("a file deleted but not committed is neither a test to run nor a file to lint, and the tests that imported it still run (HEY-54)", () => {
  const checkout = repository(CHAIN);
  const { root } = checkout;
  rmSync(join(root, "src/unrelated.test.ts"));
  rmSync(join(root, "src/leaf.ts"));
  const plan = planSinceMain(checkout);
  assert.equal(plan.suite, 2);
  assert.deepEqual(plan.lint, { kind: "files", files: [] });
  assert.deepEqual(selectedFiles(plan.tests), ["src/deep.test.ts", "src/direct.test.ts"]);
});

testEach("the arguments are --plan and --base <ref>, and anything else is refused", [
  { name: "none", argv: [], expected: { plan: false, base: undefined } },
  { name: "plan", argv: ["--plan"], expected: { plan: true, base: undefined } },
  { name: "base then plan", argv: ["--base", "origin/dev", "--plan"], expected: { plan: true, base: "origin/dev" } },
  { name: "an unknown first argument", argv: ["--bogus"], expected: null },
  { name: "an unknown argument after a good one", argv: ["--plan", "stray"], expected: null },
  { name: "a base with no ref", argv: ["--base"], expected: null },
  { name: "the literal -- pnpm passes", argv: ["--", "--plan"], expected: { plan: true, base: undefined } },
], ({ argv, expected }) => {
  assert.deepEqual(parseArguments(argv), expected);
});

test("the suite runs without the variables npm run adds and keeps the rest, the caller's host among them, so the runner can watch it (HEY-74)", () => {
  const environment = { PATH: "/bin", HOME: "/home/x", npm_lifecycle_event: "check:changed", npm_config_local_prefix: "/r", INIT_CWD: "/r", KEPT: "kept", ATOMAUT_HOST: "/home/x/.agent-org/host.json" };
  assert.deepEqual(suiteEnvironment(environment), { PATH: "/bin", HOME: "/home/x", KEPT: "kept", ATOMAUT_HOST: "/home/x/.agent-org/host.json" });
});

test("the suite counts the programs each test file starts, as CI does, so a unit test that starts one is refused before the push; on another platform than Linux the numbers do not hold and it does not count", () => {
  assert.deepEqual(spawnLimitEnvironment("linux"), { ATOMAUT_SPAWN_LIMIT: "1" });
  assert.match(readFileSync(new URL("../../../.github/workflows/ci.yml", import.meta.url), "utf8"), /^ +ATOMAUT_SPAWN_LIMIT: "1"$/m, "the same switch and value as CI's suite");
  assert.deepEqual(spawnLimitEnvironment("darwin"), {});
});

test("a source the graph cannot read is an error that names it, and a source with no file is skipped", () => {
  const root = writeTree({ "src/ok.ts": "export const ok = 1;\n", "src/unreadable.ts/inner.txt": "a directory where a file is expected\n" });
  assert.deepEqual(loadSources(root, ["src/ok.ts", "src/deleted.ts"]).map((source) => source.path), ["src/ok.ts"]);
  assert.throws(() => loadSources(root, ["src/ok.ts", "src/unreadable.ts"]), /cannot read src\/unreadable\.ts, so the import graph would silently omit its imports: EISDIR/);
});

test("a run on Linux takes a host suite slot; a plan run, a run already inside a slot and a run off Linux do not (A11-513)", () => {
  assert.equal(needsSlot([], {}, "linux"), true);
  assert.equal(needsSlot(["--", "--base", "origin/main"], {}, "linux"), true);
  assert.equal(needsSlot(["--plan"], {}, "linux"), false);
  assert.equal(needsSlot([], { ATOMAUT_SUITE_SLOT: "0" }, "linux"), false);
  assert.equal(needsSlot([], {}, "darwin"), false);
});

const TYPESCRIPT_LOAD = /^import\s+(?!type\s)[^;]*?from\s+"typescript"|resolve-typescript\.ts"/m;

const loadingTypeScript = (entry: string): string[] => [...closureOf(entry)].filter(([, text]) => TYPESCRIPT_LOAD.test(text)).map(([path]) => path);

test("the process that waits for the tests loads no TypeScript and not the planner, which does (HEY-389)", () => {
  assert.deepEqual(loadingTypeScript("scripts/check-changed.ts"), []);
  assert.equal(closureOf("scripts/check-changed.ts").has("scripts/check-changed/check-plan-program.ts"), false);
  assert.notDeepEqual(loadingTypeScript("scripts/check-changed/check-plan.ts"), [], "the same walk from the planner finds TypeScript");
});

test("a named base is the one the merge base is taken with, though the default branch would answer", () => {
  const root = writeTree(CHAIN);
  const held = new MemoryRepository(root);
  const first = held.commit("base");
  held.branch("older");
  held.checkout("main");
  writeFileSync(join(root, "src/leaf.ts"), "export const leaf = 2;\n");
  held.commit("second");
  assert.equal(mergeBaseOf(root, { base: "older", git: memoryPlanGit(held) }), first);
});

test("the changed files are what git names as changed and what it does not track, sorted and once each", () => {
  const git: PlanGit = { ...repository(CHAIN).git, changedNames: () => ["src/z.ts", "src/a.ts"], untracked: () => ["src/m.ts", "src/a.ts"] };
  assert.deepEqual(changedSince("/checkout", "base", git), ["src/a.ts", "src/m.ts", "src/z.ts"]);
});
