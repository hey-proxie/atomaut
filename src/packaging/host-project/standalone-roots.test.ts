/**
 * `host-units`'s `REPO_ROOT` is the project's checkout and not the tool's: what it reads there (`.agent-org/units`, `package.json` scripts, git history) is the project's, while `SHIPPED_DIR` stays `import.meta.url`-relative.
 * The toolchain's `changed-packages` is not read here: nothing in the tool imports it, and its root is its own install's.
 * This file spells the three-up path only by building it, so the tree-wide grep does not flag the file itself.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { HOME_CHECKOUT, HOST_ENV } from "../../project/project-config.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { linkToolchain } from "../tool-copy/copied-tool-fixture.ts";
import { snapshotDirectoryFor } from "../../board/board-snapshot-scope.ts";
import type { LaneRow, Module, StandaloneTree } from "./standalone-roots.types.ts";

/** The PROJECT's checkout, which the fixtures copy from. */
const REPO = HOME_CHECKOUT;
/** The TOOL's own `src`, which is what is scanned and copied. */
const SRC =fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CHILD_TIMEOUT_MS = 60_000;

/** The one file allowed to spell it: `resolveHomeCheckout`'s `beside`, the in-tree answer when `$ATOMAUT_HOST` is unset. */
const SELF = { file: "project/project-config.ts", reason: "it IS the one place the tool finds itself: `beside` is HOME_CHECKOUT's in-tree default" };

/**
 * `import.meta.url` resolved three or more levels up: `resolve(dirname(fileURLToPath(import.meta.url)), "../../..")`, `new URL("../../../..", import.meta.url)`
 * or the same with a trailing slash, `new URL("../../../../", import.meta.url)` (#2879). The path is in one of the two groups.
 */
const CLIMB_FROM_URL = /\bimport\.meta\.url\)\s*\)?,\s*"((?:\.\.\/){2,}\.\.)\/?"|\bnew URL\(\s*"((?:\.\.\/){2,}\.\.)\/?"\s*,\s*import\.meta\.url/g;

/** How many folders a module directly in `src/lib` is below the tool's root. */
const LIB_DEPTH = 2;

/**
 * Whether `source` spells a climb of three levels or more that leaves the tool, from a module `depth` folders below the tool's root. From a deeper folder three levels up is still inside it.
 * @param source the module's text
 * @param depth how many folders the module is below the tool's root
 */
function upThreeSpellings(source: string, depth = LIB_DEPTH): boolean {
  return source.matchAll(CLIMB_FROM_URL).some((match) => (match[1] ?? match[2]).split("/").length > depth);
}

/** How many folders the module `name`, a path relative to `src`, is below the tool's root. */
const depthOf = (name: string): number => name.split("/").length;

/**
 * Non-test `.mjs` and `.ts` under `src`, folders and `src/lib` included, as paths relative to `src`. A file placed in `lib/` is read for the three-up spelling like any other, and none needs an exemption.
 */
/** The folders the layout refactor made from loose files of src: their modules were top-level modules, so they are read as those were, with their paths under the folder. */
const MOVED_FOLDERS = ["board", "pulls", "suite-slots", "test-host", "worktree", "ci", "gh", "project", "accounts", "agents", "outside", "trunk", "routes", "decisions", "failures", "holds", "sessions", "specs", "events", "host", "ticks", "readings", "checkout", "queue", "ownership", "prune-worktrees", "flags"];
const isModule = (name: string): boolean => /\.(mjs|ts)$/.test(name) && !/\.test\./.test(name);
const nonTestModules = (): string[] => [
  ...readdirSync(SRC).filter(isModule),
  ...readdirSync(join(SRC, "lib"), { recursive: true, encoding: "utf8" }).filter(isModule).map((name) => join("lib", name)),
  ...MOVED_FOLDERS.flatMap((folder) => readdirSync(join(SRC, folder), { recursive: true, encoding: "utf8" }).filter(isModule).map((name) => join(folder, name))),
];

test("POSITIVE CONTROL: the scan flags a fixture string of each of the three shapes", () => {
  assert.equal(upThreeSpellings('const R = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");'), true);
  assert.equal(upThreeSpellings('const R = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");'), true);
  assert.equal(upThreeSpellings('const R = new URL("../../../..", import.meta.url).pathname;'), true);
  assert.equal(upThreeSpellings('const R = fileURLToPath(new URL("../../../..", import.meta.url));'), true);
  assert.equal(upThreeSpellings(`const R = fileURLToPath(new URL("${"../".repeat(3)}", import.meta.url));`), true, "the trailing-slash shape (#2879)");
  assert.equal(upThreeSpellings('const own = new URL("../../host/", import.meta.url);'), false, "one level up is the tool's own directory");
  assert.equal(upThreeSpellings('const own = new URL("./board-report.ts", import.meta.url);'), false, "a path inside src is the tool's own location");
  assert.equal(upThreeSpellings('const R = HOME_CHECKOUT;'), false);
  const threeUp = `const R = new URL("${"../".repeat(3)}", import.meta.url);`;
  assert.equal(upThreeSpellings(threeUp, depthOf("lib/git/a.ts")), false, "three levels up from a folder of lib/ is the tool's own root");
  assert.equal(upThreeSpellings(`const R = new URL("${"../".repeat(4)}", import.meta.url);`, depthOf("lib/git/a.ts")), true, "four levels up from there leaves the tool");
});

test("the scan reads a real population, and it contains SELF (so SELF's exemption is the only thing between it and green)", () => {
  const modules = nonTestModules();
  assert.ok(modules.length > 50, `only ${modules.length} modules scanned`);
  assert.ok(modules.includes(SELF.file));
  const selfSource = readFileSync(join(SRC, SELF.file), "utf8");
  assert.equal(upThreeSpellings(selfSource), true,`SELF no longer spells it: ${SELF.reason}`);
  assert.ok(modules.includes(join("lib", "tree-wide-guard.ts")), "the scan reaches lib/");
  assert.ok(modules.some((name) => name.startsWith("lib/")) && modules.some((name) => !name.startsWith("lib/")), "both directories are read");
});

test("no non-test packages/agent-org/src/*.mjs or src/lib/*.mjs resolves import.meta.url three levels up, except SELF", () => {
  const offenders = nonTestModules()
    .filter((name) => name !== SELF.file)
    .filter((name) => upThreeSpellings(readFileSync(join(SRC, name), "utf8"), depthOf(name)));
  assert.deepEqual(offenders, [], "each should take HOME_CHECKOUT from project-config.ts");
});

const scratchDirectories: string[] = [];
test.after(() => {
  for (const directory of scratchDirectories) rmSync(directory, { recursive: true, force: true });
});

const FIXTURE_LANES = { lanes: [{ lane: "fixture-lane", owner: "fixture-owner", branchPrefixes: ["fx/"], paths: ["fx/"], why: "fixture" }] };
const FIXTURE_FACTS = { owned: ["fixture-owned/"], facts: [{ id: "fixture-fact", states: ["x"] }] };
const FIXTURE_ROOT_FILE = "FIXTURE-ROOT-FILE.md";

/**
 * A scratch project: a declaration, the two owner-maintained files, and a git history holding one root file.
 * `cause-declaration.ts` requires the plugin the declaration names at import, and a second project cannot reach a11ign's `src` by relative path, so the fixture brings a plugin of its own that declares no causes.
 * `project-roles.ts` refuses a project without its role briefs.
 * The plugin goes where the copied declaration names it, since CI pins a project at a ref that may still say `causes.mjs`.
 */
function fixtureProject(): string {
  const checkout = join(scratch(), "fixture-project");
  mkdirSync(join(checkout, ".agent-org"), { recursive: true });
  mkdirSync(join(checkout, "docs"), { recursive: true });
  cpSync(join(REPO, ".agent-org/project.json"), join(checkout, ".agent-org/project.json"));
  cpSync(join(REPO, ".agent-org/roles"), join(checkout, ".agent-org/roles"), { recursive: true });
  const causes = JSON.parse(readFileSync(join(checkout, ".agent-org/project.json"), "utf8")).causes;
  if (causes !== undefined) { writeCausePlugin(checkout, causes.module); }
  writeFileSync(join(checkout, "docs/lane-ownership.json"), JSON.stringify(FIXTURE_LANES));
  writeFileSync(join(checkout, "docs/owned-path-facts.json"), JSON.stringify(FIXTURE_FACTS));
  writeFileSync(join(checkout, FIXTURE_ROOT_FILE), "x\n");
  const git = (...arguments_: string[]) => {
    const run = spawnSync("git", ["-C", checkout, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...arguments_], { encoding: "utf8", env: sandboxGitEnvironment() });
    assert.equal(run.status, 0, run.stderr);
  };
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "fixture");
  return checkout;
}

function writeCausePlugin(checkout: string, moduleFile: string): void {
  const pluginPath = join(checkout, ".agent-org", moduleFile);
  mkdirSync(dirname(pluginPath), { recursive: true });
  writeFileSync(pluginPath, "export const causeDeclarations = [];\n");
}

function scratch(): string {
  const directory = mkdtempSync(join(tmpdir(), "standalone-roots-"));
  scratchDirectories.push(directory);
  return directory;
}

/**
 * `src` copied as the standalone repository lays it out, tests left behind: `<scratch>/tool/src`.
 * The toolchain is linked beside it, the tool's one declared dependency, so `tool/src` resolves its bare specifiers.
 * A `package.json` with `"type":"module"` is written beside it, since without it tsx loads the `.ts` files as CommonJS.
 */
function standaloneTree(): StandaloneTree {
  const aboveTool = scratch();
  const source = join(aboveTool, "tool", "src");
  cpSync(SRC, source, { recursive: true, filter: (from) => !/\.test\.[mc]?[jt]s$/.test(from) });
  linkToolchain(join(aboveTool, "tool"));
  writeFileSync(join(source, "..", "package.json"), '{"type":"module"}');
  return { source, aboveTool };
}

/**
 * a11ign's own host file with its primary replaced: `wake` and `work-gate` read the whole file at import (`home`, `binDir`, `gh`), not only the primary.
 * @param checkout the project checkout the host file's primary points at
 */
function writeHost(checkout: string): string {
  const path = join(scratch(), "host.json");
  const host = JSON.parse(readFileSync(join(REPO, ".agent-org/host.json"), "utf8"));
  writeFileSync(path, JSON.stringify({ ...host, primary: "acme", projects: [{ id: "acme", checkout }] }));
  return path;
}

const TREE_FACTS = join(REPO, "docs/owned-path-facts.json");
/**
 * The project's owned-path facts as `loadFacts()` reads them in-tree, or `null` when the file is absent (CANNOT_ASK in `owned-path-signoff.ts`): the expectation follows the file and does not assume it is there.
 */
const TREE_OWNED = existsSync(TREE_FACTS) ? JSON.parse(readFileSync(TREE_FACTS, "utf8")).owned : null;

const MODULES: Module[] = [
  { name: "board-data ROOT", file: "board/board-data.ts", answer: "m.ROOT",
    expectedInFixture: (checkout) => checkout, expectedInTree: REPO },
  { name: "lane-ownership loadLanes()", file: "ownership/lane-ownership.ts", answer: "m.loadLanes()?.lanes.map((l) => l.lane)",
    expectedInFixture: () => ["fixture-lane"], expectedInTree: JSON.parse(readFileSync(join(REPO, "docs/lane-ownership.json"), "utf8")).lanes.map((entry: LaneRow) => entry.lane) },
  { name: "owned-path-signoff loadFacts()", file: "ownership/owned-path-signoff.ts", answer: "m.loadFacts()?.owned ?? null",
    expectedInFixture: () => FIXTURE_FACTS.owned, expectedInTree: TREE_OWNED },
  { name: "region-paths rootFilesOnMain()", file: "specs/region-paths.ts", answer: `m.rootFilesOnMain().files.has(${JSON.stringify(FIXTURE_ROOT_FILE)})`,
    expectedInFixture: () => true, expectedInTree: false },
  { name: "wake REPO_ROOT", file: "wake/reviewer-tokens-and-checkouts.ts", answer: "m.REPO_ROOT",
    expectedInFixture: (checkout) => checkout, expectedInTree: REPO },
  { name: "work-gate REPO_CHECKOUT", file: "work-gate/reads.ts", answer: "m.REPO_CHECKOUT",
    expectedInFixture: (checkout) => checkout, expectedInTree: REPO },
  { name: "board-snapshot-scope SNAPSHOT_DIR", file: "board/board-snapshot-scope.ts", answer: "m.SNAPSHOT_DIR",
    expectedInFixture: (checkout) => join(checkout, "runs", "board-snapshots"), expectedInTree: snapshotDirectoryFor(REPO) },
  { name: "host-units REPO_ROOT", file: "host-units/shipped-unit-texts-and-declarations.ts", answer: "m.REPO_ROOT",
    expectedInFixture: (checkout) => checkout, expectedInTree: REPO },
];

/**
 * Import `<src>/<file>` in a child and print `answer` as JSON. `host` undefined removes `$ATOMAUT_HOST` whatever this process holds.
 * @param source the tree the module is imported from
 * @param module the module, and the expression the child prints from it
 * @param host the host file set as `$ATOMAUT_HOST`, or undefined to leave it unset
 */
function readIn(source: string, module: Module, host: string | undefined): unknown {
  const environment = { ...process.env };
  delete environment[HOST_ENV];
  if (host !== undefined) environment[HOST_ENV] = host;
  const program = `const m = await import(${JSON.stringify(join(source, module.file))});console.log(JSON.stringify(${module.answer}));`;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", program], { env: environment, encoding: "utf8", timeout: CHILD_TIMEOUT_MS });
  assert.equal(child.status, 0, `${module.name}: the child failed:\n${child.stderr}`);
  return JSON.parse(child.stdout.trim().split("\n").at(-1) as string);
}

for (const module of MODULES) {
  test(`${module.name}: with $ATOMAUT_HOST set, the fixture checkout and not the directory above tool/`, () => {
    const checkout = fixtureProject();
    const { source, aboveTool } = standaloneTree();
    const got = readIn(source, module, writeHost(checkout));
    assert.deepEqual(got, module.expectedInFixture(checkout));
    assert.notDeepEqual(got, aboveTool, "that is the up-three answer");
  });

  test(`${module.name}: read as this process was launched ($ATOMAUT_HOST as it is here), the in-tree value is unchanged`, () => {
    assert.deepEqual(readIn(SRC, module, process.env[HOST_ENV]), module.expectedInTree);
  });
}
