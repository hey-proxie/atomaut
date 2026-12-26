// eslint-disable-next-line clean-code/ai-no-inline-comments -- CI's acceptance job reads the next line only as a `//` comment (#827)
// no-token: declaredGhAccount -- `git` and the repository root are injected and `pnpm` is answered in process; no call here reaches the GitHub account lookup, which is only in the import graph
/**
 * HEY-10: A REVIEW TREE'S DEPENDENCY STEP FOLLOWS THE REPOSITORY'S SHAPE, NOT WHETHER ITS KEY IS EMPTY.
 *
 * The project's main repository (key `""`) was always given the hybrid link of one pnpm monorepo, which reads `packages/` with no check, so a
 * single-package main repository failed every review with `ENOENT ... scandir '<tree>/packages'`. Every case here goes through the whole checkout,
 * in both of its forms, on real directories and real symlinks, so "resolves to" is `realpathSync`.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join, relative } from "node:path";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { answeringPrograms } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { prepareReviewCheckout } from "../../reviewer/reviewer-gate-sync.ts";
import { prepareReviewCheckoutAsync } from "./reviewer-start-async.ts";
import type { DeclaredPackages, Form, CheckoutPair, FormBody, FormSessionBody, Registry, Restore, WorkspaceManifest } from "./review-dependency-shape.types.ts";

const restores: Restore[] = [];
afterEach(() => { while (restores.length > 0) restores.pop()?.(); });

/** The main repository's instance and a keyed repository's: what a test must hold true of both is run for each. */
const SESSIONS = ["reviewer-7", "reviewer-plugin-7"];
const FORMS: Form[] = ["sync", "async"];

const git = (_command: string, arguments_: string[]): string => (arguments_.includes("rev-parse") ? "abc12345abc12345\n" : "");

/** A clone and the review tree of `session`, both empty, with a stand-in `pnpm`; `link` runs the whole checkout in `form`, and `unpublish` names a package the registry does not hold. */
function world(session = "reviewer-7") {
  const directory = temporaryDirectory("review-shape-");
  const clone = join(directory, "clone");
  const root = join(directory, "reviews");
  const tree = join(root, session);
  for (const made of [clone, tree]) mkdirSync(made, { recursive: true });
  pnpmOnPath(directory);
  const registry: Registry = {};
  const calls: string[] = [];
  const where = { pr: 7, session, root, repoRoot: clone };
  const checkout = async (form: Form) => (form === "sync" ? prepareReviewCheckout({ ...where, git }) : await prepareReviewCheckoutAsync({ ...where, git: async (command, arguments_) => git(command, arguments_) }));
  const link = async (form: Form) => {
    const answer = await answeringPrograms(pnpmAnswering(calls, registry), () => checkout(form));
    return "refusal" in answer ? answer.refusal : null;
  };
  return { clone, tree, calls: () => calls, link, unpublish: (name: string) => { registry.unpublished = name; } };
}

/** A `pnpm` that records `<directory> <arguments>` in `calls`, holds no package `registry` names as unpublished, and, for an install, writes what the manifest declares the way pnpm does: THROUGH whatever link is at `.bin` or a scope. */
const pnpmAnswering = (calls: string[], registry: Registry): StandIn => ({ file, args: commandArguments, cwd }) => {
  if (file !== "pnpm") return undefined;
  calls.push(`${cwd} ${commandArguments.join(" ")}`);
  if (commandArguments[0] !== "install") return {};
  if (registry.unpublished !== undefined) return { status: 1, stdout: `ERR_PNPM_FETCH_404  ${registry.unpublished} is not in the npm registry\n` };
  installDeclared(cwd);
  return {};
};

function installDeclared(directory: string): void {
  const declared = JSON.parse(readFileSync(join(directory, "package.json"), "utf8")) as DeclaredPackages;
  mkdirSync(join(directory, "node_modules", ".bin"), { recursive: true });
  const names = Object.keys({ ...declared.devDependencies, ...declared.dependencies });
  for (const name of names) installPackage(directory, name);
}

function installPackage(directory: string, name: string): void {
  const link = join(directory, "node_modules", name);
  if (existsSync(link)) return;
  const stored = join(directory, "node_modules", ".pnpm", name.replace("/", "+"), "node_modules", name);
  mkdirSync(stored, { recursive: true });
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync(relative(dirname(link), stored), link);
  writeFileSync(join(directory, "node_modules", ".bin", name.split("/").pop()!), "");
}

/**
 * Until the test ends, the first `pnpm` on PATH is an empty file in `directory`: the code looks for one on disk before it starts it, and the start is answered in process.
 * @param directory the directory the file is written into
 */
function pnpmOnPath(directory: string): void {
  writeFileSync(join(directory, "pnpm"), "");
  chmodSync(join(directory, "pnpm"), 0o755);
  const before = PNPM_VARIABLES.map((name): [string, string | undefined] => [name, process.env[name]]);
  restores.push(() => { for (const variable of before) restoreVariable(variable); });
  process.env.PATH = `${directory}${delimiter}${process.env.PATH}`;
  delete process.env.npm_execpath;
}

const PNPM_VARIABLES = ["PATH", "npm_execpath"];

function restoreVariable([name, value]: [string, string | undefined]): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

/**
 * The package `name` at `dir` in both checkouts of `at`, linked at the clone's root: the shape of an installed workspace.
 * @param at the clone and the tree
 * @param at.clone the clone
 * @param at.tree the review tree
 * @param directory the package's directory
 * @param name the package's name
 */
function inBothCheckouts(at: CheckoutPair, directory: string, name: string): void {
  for (const root of [at.clone, at.tree]) workspacePackage(root, directory, { name });
  cloneLinksOwn(at.clone, directory, name);
}

/**
 * A workspace package in the checkout `root` at its directory `dir`: the manifest's `name` and `fields`, and a source file saying which checkout it is in.
 * @param root the checkout
 * @param directory the package's directory in the checkout
 * @param options the manifest's fields, the `name` included
 * @param options.name the package's name
 * @param options.dependencies the package's dependencies, when it has any
 */
function workspacePackage(root: string, directory: string, options: WorkspaceManifest): void {
  const { name, ...fields } = options;
  manifest(join(root, directory), { name, ...fields });
  write(join(root, directory, "marker"), root);
}

function manifest(root: string, fields: object): void {
  write(join(root, "package.json"), JSON.stringify(fields));
}

/**
 * What pnpm does at the root of the `clone` for its own workspace package `name` at `dir`.
 * @param clone the checkout whose root links the package
 * @param directory the package's directory
 * @param name the package's name
 */
function cloneLinksOwn(clone: string, directory: string, name: string): void {
  const link = join(clone, "node_modules", name);
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync(join(clone, directory), link);
}

/** A package `name` of the store, installed at the root of the `clone`'s `node_modules`. */
function installed(clone: string, name: string): void {
  write(join(clone, "node_modules", name, "index.js"));
}

function write(file: string, text = ""): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** Which checkout's source `name` resolves to in the `tree`. */
const sourceOf = (tree: string, name: string): string => readFileSync(join(tree, "node_modules", name, "marker"), "utf8");

const listing = (directory: string): string[] => readdirSync(directory, { recursive: true }).map(String).toSorted(compareCodeUnits);

/** One test of `name` for each form and each kind of instance, each running `body`. */
function inBothFormsAndKeys(name: string, body: FormSessionBody): void {
  for (const session of SESSIONS) inBothForms(`${session}: ${name}`, (form) => body(form, session));
}

/** One test of `name` for each form of the checkout, each running `body`. */
function inBothForms(name: string, body: FormBody): void {
  for (const form of FORMS) test(`${form}: ${name}`, body.bind(null, form));
}

inBothFormsAndKeys("a tree with no packages/ is linked from the clone", async (form, session) => {
  const at = world(session);
  manifest(at.tree, { dependencies: { yaml: "1" } });
  installed(at.clone, "yaml");
  assert.equal(await at.link(form), null);
  assert.equal(realpathSync(join(at.tree, "node_modules", "yaml")), realpathSync(join(at.clone, "node_modules", "yaml")));
});

inBothFormsAndKeys("a workspace of another scope and an unscoped package links both to the TREE's source, and makes no @a11ign", async (form, session) => {
  const at = world(session);
  inBothCheckouts(at, "packages/x", "@acme/x");
  inBothCheckouts(at, "packages/y", "y");
  installed(at.clone, "@acme/registry");
  write(join(at.clone, "node_modules", ".pnpm", "lock.yaml"));
  assert.equal(await at.link(form), null);
  for (const name of ["@acme/x", "y"]) assert.equal(sourceOf(at.tree, name), at.tree, name);
  assert.equal(realpathSync(join(at.tree, "node_modules", "@acme", "registry")), realpathSync(join(at.clone, "node_modules", "@acme", "registry")));
  assert.equal(realpathSync(join(at.tree, "node_modules", ".pnpm")), realpathSync(join(at.clone, "node_modules", ".pnpm")), "older shims reach the store by path");
  assert.equal(existsSync(join(at.tree, "node_modules", "@a11ign")), false);
  assert.equal(realpathSync(join(at.clone, "node_modules", "@acme", "x")), realpathSync(join(at.clone, "packages", "x")), "nothing was written into the clone");
});

inBothForms("a main-repository clone with no node_modules has what the tree declares installed into the tree", async (form) => {
  const at = world();
  manifest(at.tree, { dependencies: { yaml: "1" } });
  workspacePackage(at.tree, "packages/x", { name: "@acme/x" });
  assert.equal(await at.link(form), null);
  assert.deepEqual(at.calls(), [`${at.tree} install --no-lockfile --ignore-scripts`]);
  assert.ok(existsSync(join(at.tree, "node_modules", "yaml")));
  assert.equal(sourceOf(at.tree, "@acme/x"), at.tree, "a package the root does not declare is linked too");
  assert.equal(existsSync(join(at.clone, "node_modules")), false);
});

inBothForms("a clone with no node_modules refuses a workspace whose packages declare dependencies the root does not", async (form) => {
  const at = world();
  workspacePackage(at.tree, "packages/x", { name: "@acme/x", dependencies: { yaml: "1" } });
  assert.match(String(await at.link(form)), /clone\/node_modules does not exist/);
});

inBothFormsAndKeys("a clone with no node_modules starts a workspace that depends on nothing", async (form, session) => {
  const at = world(session);
  workspacePackage(at.tree, "packages/x", { name: "@acme/x" });
  assert.equal(await at.link(form), null);
  assert.equal(sourceOf(at.tree, "@acme/x"), at.tree);
});

inBothFormsAndKeys("a FILE named packages is no workspace", async (form, session) => {
  const at = world(session);
  write(join(at.tree, "packages"));
  assert.equal(await at.link(form), null);
});

inBothFormsAndKeys("a packages/ that holds no package is no workspace", async (form, session) => {
  const at = world(session);
  write(join(at.tree, "packages", "README.md"));
  assert.equal(await at.link(form), null);
});

inBothFormsAndKeys("a workspace tree whose root manifest cannot be read is refused", async (form, session) => {
  const at = world(session);
  inBothCheckouts(at, "packages/x", "@acme/x");
  write(join(at.tree, "package.json"), "{ not json");
  assert.match(String(await at.link(form)), /package\.json cannot be read as a manifest/);
});

inBothFormsAndKeys("a dependency the pull request adds to a workspace tree is installed, and nothing is written into the clone", async (form, session) => {
  const at = world(session);
  inBothCheckouts(at, "packages/x", "@acme/x");
  for (const name of ["yaml", "@other/dep"]) installed(at.clone, name);
  write(join(at.clone, "node_modules", ".bin", "yaml"));
  write(join(at.clone, "node_modules", ".pnpm", "lock.yaml"));
  assert.equal(await at.link(form), null);
  const before = listing(at.clone);
  manifest(at.tree, { dependencies: { yaml: "1", "@other/dep": "1", "@other/added": "1", added: "1" } });
  assert.equal(await at.link(form), null);
  assert.equal(at.calls().length, 1);
  assert.ok(existsSync(join(at.tree, "node_modules", "added")) && existsSync(join(at.tree, "node_modules", "@other", "added")));
  assert.equal(sourceOf(at.tree, "@acme/x"), at.tree);
  assert.deepEqual(listing(at.clone), before, "the clone is as it was");
});

inBothFormsAndKeys("a tree that starts without an unpublished dependency still resolves its own source, and keeps the scope's registry entries", async (form, session) => {
  const at = world(session);
  inBothCheckouts(at, "packages/x", "@acme/x");
  installed(at.clone, "@acme/registry");
  manifest(at.tree, { dependencies: { unpublished: "1" } });
  at.unpublish("unpublished");
  assert.equal(await at.link(form), null);
  assert.equal(existsSync(join(at.tree, "node_modules", "unpublished")), false, "CONTROL: the install did not supply it");
  assert.equal(sourceOf(at.tree, "@acme/x"), at.tree);
  assert.ok(existsSync(join(at.tree, "node_modules", "@acme", "registry", "index.js")));
  assert.equal(realpathSync(join(at.clone, "node_modules", "@acme", "x")), realpathSync(join(at.clone, "packages", "x")));
});

inBothForms("a workspace package the pull request adds and declares at the root is installed, so its own dependencies are there", async (form) => {
  const at = world();
  workspacePackage(at.tree, "packages/new", { name: "@acme/new", dependencies: { yaml: "1" } });
  manifest(at.tree, { dependencies: { "@acme/new": "workspace:*" } });
  installed(at.clone, "other");
  assert.equal(await at.link(form), null);
  assert.equal(at.calls().length, 1);
  assert.equal(sourceOf(at.tree, "@acme/new"), at.tree);
});

inBothFormsAndKeys("a workspace outside packages/ resolves to the TREE's source, and one the pull request removes not at all", async (form, session) => {
  const at = world(session);
  inBothCheckouts(at, "apps/web", "@acme/web");
  inBothCheckouts(at, "libs/core", "core");
  installed(at.clone, "@acme/registry");
  workspacePackage(at.clone, "apps/gone", { name: "@acme/gone" });
  cloneLinksOwn(at.clone, "apps/gone", "@acme/gone");
  assert.equal(await at.link(form), null);
  for (const name of ["@acme/web", "core"]) assert.equal(sourceOf(at.tree, name), at.tree, name);
  assert.ok(existsSync(join(at.tree, "node_modules", "@acme", "registry", "index.js")));
  assert.equal(lstatSync(join(at.tree, "node_modules", "@acme", "gone"), { throwIfNoEntry: false }), undefined);
  assert.deepEqual(readdirSync(join(at.clone, "node_modules", "@acme")).toSorted(compareCodeUnits), ["gone", "registry", "web"], "nothing was removed from the clone");
});

inBothFormsAndKeys("a workspace package the pull request moves to the registry keeps the copy the install gave it", async (form, session) => {
  const at = world(session);
  inBothCheckouts(at, "packages/x", "@acme/x");
  inBothCheckouts(at, "apps/web", "@acme/web");
  rmSync(join(at.tree, "apps"), { recursive: true });
  manifest(at.tree, { dependencies: { "@acme/web": "2", added: "1" } });
  assert.equal(await at.link(form), null);
  assert.equal(realpathSync(join(at.tree, "node_modules", "@acme", "web")), realpathSync(join(at.tree, "node_modules", ".pnpm", "@acme+web", "node_modules", "@acme", "web")));
});

inBothForms("a workspace package the pull request renames does not stay resolvable under its old name", async (form) => {
  const at = world();
  inBothCheckouts(at, "apps/web", "@acme/web");
  workspacePackage(at.tree, "apps/web", { name: "@acme/site" });
  assert.equal(await at.link(form), null);
  assert.equal(lstatSync(join(at.tree, "node_modules", "@acme", "web"), { throwIfNoEntry: false }), undefined);
});

inBothFormsAndKeys("a single-package tree gets no .venv of the clone's", async (form, session) => {
  const at = world(session);
  installed(at.clone, "yaml");
  write(join(at.clone, ".venv", "pyvenv.cfg"));
  assert.equal(await at.link(form), null);
  assert.equal(existsSync(join(at.tree, ".venv")), false);
});

inBothForms("a tree that falls back to an install still has the clone's .venv", async (form) => {
  const at = world();
  workspacePackage(at.tree, "packages/x", { name: "@acme/x" });
  manifest(at.tree, { dependencies: { added: "1" } });
  installed(at.clone, "yaml");
  write(join(at.clone, ".venv", "pyvenv.cfg"));
  assert.equal(await at.link(form), null);
  assert.equal(realpathSync(join(at.tree, ".venv")), realpathSync(join(at.clone, ".venv")));
});

inBothFormsAndKeys("a .venv the tree made for itself is kept", async (form, session) => {
  const at = world(session);
  inBothCheckouts(at, "packages/x", "@acme/x");
  write(join(at.clone, ".venv", "pyvenv.cfg"));
  write(join(at.tree, ".venv", "own"));
  assert.equal(await at.link(form), null);
  assert.ok(existsSync(join(at.tree, ".venv", "own")));
});

inBothForms("a scope whose last package the pull request removes does not leave the clone's source resolving", async (form) => {
  const at = world();
  inBothCheckouts(at, "packages/x", "@acme/x");
  assert.equal(await at.link(form), null);
  assert.equal(sourceOf(at.tree, "@acme/x"), at.tree, "CONTROL: it resolved before the re-point");
  rmSync(join(at.tree, "packages", "x"), { recursive: true });
  workspacePackage(at.tree, "packages/z", { name: "z" });
  assert.equal(await at.link(form), null);
  assert.equal(lstatSync(join(at.tree, "node_modules", "@acme", "x"), { throwIfNoEntry: false }), undefined);
});

inBothFormsAndKeys("a node_modules the pull request committed as a link to the clone's is never written through", async (form, session) => {
  const at = world(session);
  inBothCheckouts(at, "packages/x", "@acme/x");
  installed(at.clone, "yaml");
  for (const directory of ["", "packages/x"]) symlinkSync(join(at.clone, "node_modules"), join(at.tree, directory, "node_modules"));
  const before = listing(join(at.clone, "node_modules"));
  assert.equal(await at.link(form), null);
  assert.deepEqual(listing(join(at.clone, "node_modules")), before, "the clone is as it was");
  assert.equal(realpathSync(join(at.clone, "node_modules", "@acme", "x")), realpathSync(join(at.clone, "packages", "x")));
  assert.equal(lstatSync(join(at.tree, "node_modules")).isDirectory(), true);
  assert.equal(sourceOf(at.tree, "@acme/x"), at.tree);
});

inBothForms("a scope an earlier run linked whole to the clone's is made the tree's own directory, never written through", async (form) => {
  const at = world();
  workspacePackage(at.tree, "packages/x", { name: "@acme/x" });
  installed(at.clone, "@acme/registry");
  mkdirSync(join(at.tree, "node_modules"), { recursive: true });
  symlinkSync(join(at.clone, "node_modules", "@acme"), join(at.tree, "node_modules", "@acme"));
  assert.equal(await at.link(form), null);
  assert.equal(lstatSync(join(at.tree, "node_modules", "@acme")).isDirectory(), true);
  assert.deepEqual(readdirSync(join(at.clone, "node_modules", "@acme")), ["registry"]);
});

for (const session of SESSIONS) {
  test(`async ${session}: a ui/ package gets its install and browser after the clone's entries are linked`, async () => {
    const at = world(session);
    manifest(join(at.tree, "ui"), { name: "ui", devDependencies: { "playwright-core": "1" } });
    installed(at.clone, "yaml");
    assert.equal(await at.link("async"), null);
    assert.deepEqual(at.calls(), [`${at.tree}/ui install --no-lockfile --ignore-scripts`, `${at.tree}/ui exec playwright-core install chromium`]);
  });
}
