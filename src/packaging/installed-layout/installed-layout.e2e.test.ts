// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Nothing here reaches a real `gh` or the network: the package is installed from a scratch repository, `typescript` from a fixture directory, and `pnpm` runs `--offline`.
 * The probe is `worktrees:prune`, a dry run that imports `project-config.ts`, so it exits 0 exactly when the project resolved; no command answers `--help` with exit 0, since every program refuses unknown flags on purpose.
 * `row-file` is not the probe because it refuses without `--session=`.
 * The `typescript` resolver's own cases start no program and are in `installed-layout.test.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse, stringify } from "yaml";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { installedRuntimeOverrides, linkToolchain } from "../tool-copy/copied-tool-fixture.ts";
import { runBounded } from "./bounded-install.test.support.ts";
import type { EmptyRepositoryCache, InstalledProjectOptions, LockfileOverrides } from "./installed-layout.e2e.types.ts";

const TOOL_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const PNPM_TIMEOUT_MS = 120_000;
/** The installed `src/` holds well over this many files; a count this low means the install is empty and the "no test file" line below proves nothing. */
const MIN_INSTALLED_SRC_ENTRIES = 50;
const FIXTURE_TYPESCRIPT = "6.99.0";
const PROJECT_FILE = ".agent-org/project.json";
const HOST_ENV = "ATOMAUT_HOST";

const scratchDirectories: string[] = [];
test.after(() => {
  for (const directory of scratchDirectories) rmSync(directory, { recursive: true, force: true });
});

/** The smallest declaration the tool's modules read at import: a project of nobody's, so nothing here is a11ign's. */
const DECLARATION = {
  schema: 1,
  tracker: [{ key: "", repo: "acme/widgets", board: { owner: "acme", number: 1 } }],
  code: [{ key: "", repo: "acme/widgets" }],
  units: { prefix: "acme-", boardReportWorkflow: "board.yml", own: [] },
  vocabulary: {
    labels: { backlog: "backlog", needsChairman: "needs:chairman", outOfRelease: "out-of-release", blocked: "blocked" },
    prefixes: { lane: "lane:", session: "session:", answer: "answer:" },
    milestones: { roadToVersionOne: "Road to one", outOfRelease: "Out of release" },
    lanesFile: "lanes.json",
    templateFields: { acceptance: "Acceptance", closes: "Closes", fleet: "Fleet" },
    fleetQuestion: "Does it need the fleet?",
    resources: [],
  },
};

/**
 * An empty project, with or without its own `typescript`, that has `atomaut` installed from the tagged repository.
 * The install uses a `#semver:` range, since pnpm resolves that against a `file://` URL, so no `#v0.1.0` fallback is needed.
 * @param given the install's options
 * @param given.withTypescript whether the project gets its own `typescript` before `atomaut` is added
 */
function installedProject({ withTypescript }: InstalledProjectOptions) {
  const project = projectRepository();
  writeOverridingManifest(project);
  const typescript = withTypescript ? [`typescript@file:${fixtureTypescript()}`] : [];
  const added = pnpm(project, "add", "--offline", "-D", ...typescript, `atomaut@git+file://${taggedTool()}#semver:^0.1.0`);
  return { project, added };
}

/**
 * The tool declares runtime dependencies (`@hey-proxie/toolchain` and the others `installedRuntimeOverrides` names) and `pnpm` runs `--offline`, so each is resolved from the one this checkout
 * has installed, by an override, and not from a registry mirror this machine may not hold. The overrides are in `pnpm-workspace.yaml`, which pnpm 10 (CI's pin) and pnpm 12 (the host's) both read:
 * pnpm 12 no longer reads `package.json`'s `pnpm` field, so there the overrides would be ignored and the install would only pass from a warm store.
 * @param project the scratch project directory the manifest and workspace file are written into
 */
function writeOverridingManifest(project: string): void {
  writeFileSync(join(project, "package.json"), JSON.stringify({ name: "acme-widgets", version: "1.0.0", private: true }));
  writeFileSync(join(project, "pnpm-workspace.yaml"), stringify({ overrides: installedRuntimeOverrides() }));
}

function pnpm(cwd: string, ...commandArguments: string[]) {
  const command = commandArguments.find((argument) => !argument.startsWith("-"));
  return runBounded({ name: `pnpm ${command}`, program: "pnpm", args: commandArguments, cwd, env: cleanEnvironment(), limitMs: PNPM_TIMEOUT_MS });
}

/** A `typescript` package that is a version and the members the resolver requires, so "which one did the tool read" has an answer no real compiler could give. */
function fixtureTypescript(): string {
  const directory = scratch();
  writeFileSync(join(directory, "package.json"), JSON.stringify({ name: "typescript", version: FIXTURE_TYPESCRIPT, main: "index.js" }));
  writeFileSync(join(directory, "index.js"), `module.exports = { version: ${JSON.stringify(FIXTURE_TYPESCRIPT)}, ScriptTarget: { Latest: 99 }, createSourceFile() {}, forEachChild() {} };\n`);
  return directory;
}

/**
 * The package as a project would get it: its files at a commit tagged `v0.1.0`, in a scratch repository a `file://` URL names.
 * `plugins` is copied when it exists, since the registry reads the bundled plugins from the checkout and a release tag holds them.
 */
function taggedTool(): string {
  const repository = scratch();
  const bundled = existsSync(join(TOOL_ROOT, "plugins")) ? ["plugins"] : [];
  for (const entry of ["package.json", "README.md", "docs/guide", "LICENSE", "src", "host", ...bundled]) cpSync(join(TOOL_ROOT, entry), join(repository, entry), { recursive: true });
  cpSync(initialised(), repository, { recursive: true });
  git(repository, "add", "-A");
  git(repository, "commit", "-q", "-m", "release v0.1.0");
  git(repository, "tag", "v0.1.0");
  return repository;
}

const emptyRepositoryCache: EmptyRepositoryCache = {};
/** One `git init`, copied for every repository this file needs, so that each costs no program. */
function initialised(): string {
  emptyRepositoryCache.path ??= makeEmptyRepository();
  return emptyRepositoryCache.path;
}

function makeEmptyRepository(): string {
  const repository = scratch();
  git(repository, "init", "-q", "-b", "main");
  return repository;
}

function git(cwd: string, ...commandArguments: string[]): string {
  return execFileSync("git", ["-c", "user.email=t@example.test", "-c", "user.name=t", ...commandArguments], { cwd, encoding: "utf8", env: cleanEnvironment() });
}

/** The environment a project's shell has WITHOUT the two things the installed tool must not need. */
function cleanEnvironment(): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = sandboxGitEnvironment();
  delete environment.NODE_PATH;
  delete environment[HOST_ENV];
  return environment;
}

function scratch(): string {
  const base = tmpdir();
  const directory = realpathSync(mkdtempSync(join(base, "installed-layout-")));
  scratchDirectories.push(directory);
  return directory;
}

/** A git repository that DECLARES a project. */
function projectRepository(): string {
  const directory = bareRepository();
  mkdirSync(join(directory, ".agent-org"));
  writeFileSync(join(directory, PROJECT_FILE), JSON.stringify(DECLARATION));
  return directory;
}

/** A git repository that declares NOTHING. */
function bareRepository(): string {
  const directory = scratch();
  cpSync(initialised(), directory, { recursive: true });
  return directory;
}

function writeSeededHostFile(): string {
  const seeded = projectRepository();
  const hostFile = join(scratch(), "host.json");
  writeFileSync(hostFile, JSON.stringify({ schema: 1, primary: "p", projects: [{ id: "p", checkout: seeded }] }));
  return hostFile;
}

if (process.env[HOST_ENV] === undefined || process.env[HOST_ENV] === "") process.env[HOST_ENV] = writeSeededHostFile();
/**
 * `project-config.ts` resolves its checkout when it is imported, so a tree with no project cannot import it; the host seeded above is for this import alone.
 * The seeding must stay above any `test(` call: a top-level `await` after one lets the first tests finish, and `test.after` deletes the seeded host mid-import.
 */
const { ProjectDeclarationRefusal, resolveHomeCheckout } = await import("../../project/project-config.ts");

const installed = installedProject({ withTypescript: true });
const toolDirectory = (project: string) => join(project, "node_modules", "atomaut");

/**
 * The installed package copied to a directory that is no `node_modules`, and run from there.
 * Node 24 refuses to strip types under `node_modules`, where a git dependency is installed as raw source.
 * Only the package is copied, not the project's `node_modules` its dependency sits in, so `linkToolchain` links that dependency in.
 * The copy stands in for how the host runs the tool, from a checkout, and is not a loader.
 * @param project the project the package is installed in
 */
function outsideNodeModules(project: string): string {
  const copy = join(scratch(), "atomaut");
  cpSync(realpathSync(toolDirectory(project)), copy, { recursive: true });
  linkToolchain(copy);
  return copy;
}
const standaloneCopy = installed.added.status === 0 ? outsideNodeModules(installed.project) : "";
const binOf = () => join(standaloneCopy, "src", "bin.ts");
/** A failed install is one failure, the first test's: every test that reads the installed package is skipped, not failed. */
const needsInstall = { skip: installed.added.status !== 0 && "the install failed, and the first test says why" };

function runInstalled(cwd: string, ...commandArguments: string[]) {
  return spawnSync(process.execPath, [binOf(), ...commandArguments], { cwd, encoding: "utf8", env: cleanEnvironment() });
}

test("(a) the tool installs through `pnpm add -D` as a git dependency pinned by `#semver:`", () => {
  assert.equal(installed.added.status, 0, installed.added.report);
  const installedDirectory = toolDirectory(installed.project);
  assert.ok(existsSync(join(installedDirectory, "src", "bin.ts")), "the installed package has no src/bin.ts");
});

test("(a) POSITIVE CONTROL: the project's lockfile carries every runtime override, so the installing pnpm read them and did not resolve the dependencies from a warm store", needsInstall, () => {
  const lockfile = parse(readFileSync(join(installed.project, "pnpm-lock.yaml"), "utf8")) as LockfileOverrides;
  assert.deepEqual(lockfile.overrides, installedRuntimeOverrides());
});

/** The row pins Node's refusal, so no check pnpm makes before `exec` (a stale-lockfile install, or a refusal of its own) may stand between the command and Node, whichever pnpm the host has. */
const NO_DEPENDENCY_CHECK = "--config.verify-deps-before-run=false";

test("(a) #4389 the pinned copy REFUSES where it is installed: Node 24 will not strip types under node_modules, and the package is raw source (the positive control for the runs below)", needsInstall, () => {
  const run = pnpm(installed.project, NO_DEPENDENCY_CHECK, "exec", "atomaut", "worktrees:prune");
  assert.notEqual(run.status, 0, "the pinned copy ran in place, so the trap this row measured is gone and the copy below is no longer needed");
  assert.match(run.stderr, /ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING/);
});

test("(a) the same package outside node_modules runs a command with no NODE_PATH and no ATOMAUT_HOST, serving the repository it is run in", needsInstall, () => {
  const run = runInstalled(installed.project, "worktrees:prune");
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.doesNotMatch(run.stderr, /REFUSED/);
});

test("(a) a subdirectory of the project is the same project: the repository, not the directory, is what is served", needsInstall, () => {
  const sub = join(installed.project, "docs", "deep");
  mkdirSync(sub, { recursive: true });
  const run = runInstalled(sub, "worktrees:prune");
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
});

test("(a) `typescript` resolves to the PROJECT's, through the tool, with no NODE_PATH", needsInstall, () => {
  const url = pathToFileURL(join(standaloneCopy, "src", "lib", "source-reading", "resolve-typescript.ts")).href;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", `const { resolveTypescript } = await import(${JSON.stringify(url)}); console.log(resolveTypescript().version);`],
    { cwd: installed.project, encoding: "utf8", env: cleanEnvironment() });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.trim(), FIXTURE_TYPESCRIPT);
});

test("(b) POSITIVE CONTROL: the same installed tool, run where no declaration is, REFUSES naming the file and the directory it looked in", needsInstall, () => {
  const bare = bareRepository();
  const run = runInstalled(bare, "worktrees:prune");
  assert.notEqual(run.status, 0, "it served a repository that declares no project");
  assert.ok(run.stderr.includes(PROJECT_FILE), run.stderr);
  assert.ok(run.stderr.includes(bare), `the directory looked in (${bare}) is not named:\n${run.stderr}`);
  assert.doesNotMatch(run.stderr, /ENOENT/);
});

test("(b) outside any git repository it REFUSES naming the working directory and that it is in no repository holding a declaration", needsInstall, () => {
  const outside = scratch();
  const run = runInstalled(outside, "worktrees:prune");
  assert.notEqual(run.status, 0);
  assert.ok(run.stderr.includes(PROJECT_FILE) && run.stderr.includes(outside) && run.stderr.includes("is not inside a repository that holds one"), run.stderr);
});

test("(c) `atomaut no-such-command` from the installed tool REFUSES and lists the commands", needsInstall, () => {
  const run = runInstalled(installed.project, "no-such-command");
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /`no-such-command` is not a command/);
  assert.ok(run.stderr.includes("\n  row-file "), run.stderr);
});

test("what a project gets: src/bin.ts, host/, LICENSE, README.md, the guide pages its links name, and no test file, and why none is needed at run time", needsInstall, () => {
  const directory = toolDirectory(installed.project);
  for (const entry of ["src/bin.ts", "src/commands.ts", "host", "LICENSE", "README.md", "docs/guide/install.md", "package.json"]) assert.ok(existsSync(join(directory, entry)), `${entry} is not installed`);
  const tests = (readdirSync(directory, { recursive: true }) as string[]).filter((path) => /\.test\.(ts|mjs)$/.test(path));
  assert.deepEqual(tests, [], "a test file was installed: they read the project's tree and run in this repository's CI, so a project has no use for them");
  assert.ok(existsSync(join(directory, "src")) && readdirSync(join(directory, "src")).length > MIN_INSTALLED_SRC_ENTRIES, "the installed src/ is nearly empty: the positive control for the line above");
});

/** A host file whose primary project is `checkout`. */
function hostNaming(checkout: string): string {
  const hostFile = join(scratch(), "host.json");
  writeFileSync(hostFile, JSON.stringify({ schema: 1, primary: "p", projects: [{ id: "p", checkout }] }));
  return hostFile;
}

/** What the resolver's `beside` is for a tool in `toolSourceDirectory`: `src` up three, which is the checkout in the monorepo and a directory in the store when installed. */
const upThree = (toolSourceDirectory: string) => resolve(toolSourceDirectory, "../../..");

const monorepo = projectRepository();
const monorepoTool = join(monorepo, "packages", "agent-org", "src");
const standaloneParent = scratch();
const standaloneTool = join(standaloneParent, "atomaut", "src");
const installedTool = join(installed.project, "node_modules", ".pnpm", "atomaut@git+file+x", "node_modules", "atomaut", "src");
const hostsProject = projectRepository();
const standaloneProject = projectRepository();

/** One row per layout and where the command is run: what answers when `$ATOMAUT_HOST` is unset. */
const UNSET_TABLE = [
  { layout: "monorepo (packages/agent-org/src)", toolDir: monorepoTool, cwd: scratch(), answers: monorepo },
  { layout: "installed (node_modules/.pnpm/.../atomaut/src), run in the project", toolDir: installedTool, cwd: installed.project, answers: installed.project },
  { layout: "installed, run in a subdirectory of the project", toolDir: installedTool, cwd: join(installed.project, "docs"), answers: installed.project },
  { layout: "installed, run in a repository that declares another project", toolDir: installedTool, cwd: monorepo, answers: monorepo },
  { layout: "standalone (the tool's own checkout), run in a repository that declares a project", toolDir: standaloneTool, cwd: standaloneProject, answers: standaloneProject },
  { layout: "standalone, run in a subdirectory of a repository that declares a project", toolDir: standaloneTool, cwd: join(standaloneProject, "docs", "deep"), answers: standaloneProject },
] as const;

for (const row of UNSET_TABLE) {
  test(`layout table, ${HOST_ENV} unset: ${row.layout} answers the project`, () => {
    mkdirSync(row.cwd, { recursive: true });
    assert.equal(resolveHomeCheckout({ env: {}, toolDir: row.toolDir, beside: upThree(row.toolDir), cwd: row.cwd }), row.answers);
  });
}

/** Where a standalone tool is run and holds no declaration: the tool's own checkout (a repository with none), a directory in no repository (the home directory). */
const STANDALONE_REFUSED = [
  { where: "the tool's own checkout, a repository that declares nothing", cwd: () => bareRepository() },
  { where: "a directory inside that checkout", cwd: () => { const sub = join(bareRepository(), "src"); mkdirSync(sub); return sub; } },
  { where: "a directory in no git repository (the home directory's case)", cwd: () => scratch() },
] as const;

for (const row of STANDALONE_REFUSED) {
  test(`layout table, ${HOST_ENV} unset: the tool's own checkout run in ${row.where} still REFUSES naming the variable (#3039)`, () => {
    assert.throws(() => resolveHomeCheckout({ env: {}, toolDir: standaloneTool, beside: upThree(standaloneTool), cwd: row.cwd() }), (error: unknown) => {
      assert.ok(error instanceof ProjectDeclarationRefusal);
      assert.equal((error as any).field, HOST_ENV);
      assert.ok(error.message.includes(PROJECT_FILE), error.message);
      return true;
    });
  });
}

test("layout table, installed form never answers inside node_modules", () => {
  const answer = resolveHomeCheckout({ env: {}, toolDir: installedTool, beside: upThree(installedTool), cwd: installed.project });
  assert.ok(!answer.split("/").includes("node_modules"), `the installed form answered a directory inside node_modules: ${answer}`);
});

test("layout table, installed, run where no declaration is: REFUSES naming the file and the directory, never a guess", () => {
  const bare = bareRepository();
  assert.throws(() => resolveHomeCheckout({ env: {}, toolDir: installedTool, beside: upThree(installedTool), cwd: bare }), (error: unknown) => {
    assert.ok(error instanceof ProjectDeclarationRefusal);
    assert.equal((error as any).field, PROJECT_FILE);
    assert.ok(error.message.includes(bare) && error.message.includes(PROJECT_FILE), error.message);
    return true;
  });
});

for (const [layout, tool, cwd] of [
  ["monorepo", monorepoTool, monorepo],
  ["the tool's own checkout", standaloneTool, standaloneParent],
  ["installed", installedTool, installed.project],
] as const) {
  test(`layout table, ${HOST_ENV} set: ${layout} answers the host file's primary project, whatever the layout would have said`, () => {
    assert.equal(resolveHomeCheckout({ env: { [HOST_ENV]: hostNaming(hostsProject) }, toolDir: tool, beside: upThree(tool), cwd }), hostsProject);
  });
}
