// eslint-disable-next-line clean-code/ai-no-inline-comments -- CI's acceptance job reads the next line only as a `//` comment (#827)
// no-token: none -- the real `pnpm` installs packages packed as local tarballs into temporary directories; nothing here reaches a registry, `git`, `herdr` or GitHub
/**
 * HEY-275: A PULL REQUEST IS REVIEWED ON THE PACKAGES ITS LOCKFILE PINS.
 *
 * A review tree's packages were links into the shared clone, which the reviewer may only read: an acceptance that starts with `pnpm install` died at EROFS there, and a changed lockfile was reviewed on the clone's packages. These tests
 * give the install as a stand-in; `own-packages.e2e.test.ts` runs the real `pnpm`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { hasOwnPackages, isOwnPackagesNeeded } from "./own-packages.ts";
import { emptyWorld, giveDependencies, refuseInstall, SESSION, stateOf, STORE, write } from "./own-packages.test.support.ts";
import type { TreeInstallAsync, InstallNote } from "./review-install.types.ts";
import { reviewerEnvironment } from "./reviewer-environment.ts";
import type { FailingWorldOptions, LockfileOptions, World } from "./own-packages.types.ts";

const DECISIONS: [string, Parameters<typeof lockfiles>[0], boolean][] = [
  ["the clone's install is of the same lockfile", { tree: "a", installed: "a", treeUi: "u", cloneUi: "u" }, false],
  ["the tree has no lockfile", { installed: "a", treeUi: "u" }, false],
  ["the clone's install is of another lockfile, whatever its checkout holds", { tree: "a", clone: "a", installed: "b" }, true],
  ["the clone has no install", { tree: "a", clone: "a" }, true],
  ["the ui/ lockfile is not the clone's", { tree: "a", installed: "a", treeUi: "u", cloneUi: "v" }, true],
  ["the clone has no ui/ lockfile", { tree: "a", installed: "a", treeUi: "u" }, true],
];

for (const [name, files, expected] of DECISIONS) {
  test(`${expected ? "own packages" : "links"} when ${name}`, () => {
    const at = lockfiles(files);
    assert.equal(isOwnPackagesNeeded({ path: at.tree, repoRoot: at.clone }), expected);
  });
}

test("own packages when an earlier head was given them, with the clone's own lockfile", () => {
  const at = lockfiles({ tree: "a", installed: "a" });
  mkdirSync(join(at.tree, STORE), { recursive: true });
  assert.equal(isOwnPackagesNeeded({ path: at.tree, repoRoot: at.clone }), true);
});

const LOCK_OF_WEB = "importers:\n\n  .: {}\n\n  'apps/web':\n    dependencies: {}\n";

/** A clone that has `yaml` installed from another lockfile, and a tree whose manifest declares `declared` and whose lockfile is `tree`; the clone's checkout has the lockfile `clone`. */
function failingWorld({ tree, clone, declared = "yaml" }: FailingWorldOptions): World {
  const at = lockfiles({ tree, clone, installed: "older" });
  write(join(at.clone, "node_modules/yaml/index.js"));
  write(join(at.tree, "package.json"), JSON.stringify({ dependencies: { [declared]: "1" } }));
  write(join(at.tree, "packages/x/package.json"), JSON.stringify({ name: "@acme/x" }));
  write(join(at.tree, "node_modules/.cache/app-tokens/reviewer.token"), "token");
  return at;
}

/** A world that holds the lockfiles given, and nothing else: `tree` and `treeUi` are the tree's, `clone` and `cloneUi` the clone's checkout's, and `installed` is what the clone's packages came from. */
function lockfiles({ tree, clone, installed, treeUi, cloneUi }: LockfileOptions): World {
  const at = emptyWorld();
  const files: [string, string | undefined][] = [[join(at.tree, "pnpm-lock.yaml"), tree], [join(at.clone, "pnpm-lock.yaml"), clone], [join(at.clone, "node_modules/.pnpm/lock.yaml"), installed],
    [join(at.tree, "ui/pnpm-lock.yaml"), treeUi], [join(at.clone, "ui/pnpm-lock.yaml"), cloneUi]];
  for (const [file, text] of files) if (text !== undefined) write(file, text);
  return at;
}

/** An install that lays part of what pnpm would in the tree of `at` and then fails, printing `said`. */
const failingInstall = (at: World, said: string): TreeInstallAsync => async () => {
  for (const file of ["node_modules/.pnpm/half", "node_modules/half/index.js", "packages/x/node_modules/half", "apps/web/node_modules/half"]) write(join(at.tree, file));
  throw Object.assign(new Error("Command failed: pnpm install"), { stdout: said });
};

function assertNothingLeft(at: World): void {
  for (const left of [STORE, "node_modules/.cache/run", "node_modules/half", "packages/x/node_modules/half", "apps/web/node_modules"]) assert.equal(existsSync(join(at.tree, left)), false, left);
  assert.ok(existsSync(join(at.tree, "node_modules/.cache/app-tokens/reviewer.token")), "the reviewer's token is kept");
}

test("a failed install of the lockfile the clone's checkout has too starts on the clone's packages, and says so", async () => {
  const at = failingWorld({ tree: LOCK_OF_WEB, clone: LOCK_OF_WEB });
  const answer = await giveDependencies(at, failingInstall(at, "ERR_PNPM_META_FETCH_FAIL"));
  assert.match((answer as InstallNote).note, /may not be the ones `pnpm-lock\.yaml` pins.*Do not try to install\. SAY SO in the verdict/);
  assert.equal(realpathSync(join(at.tree, "node_modules/yaml")), realpathSync(join(at.clone, "node_modules/yaml")));
  assertNothingLeft(at);
});

test("a failed install of a changed lockfile is refused with pnpm's reason, and the tree is not linked to the clone", async () => {
  const at = failingWorld({ tree: LOCK_OF_WEB, clone: "older" });
  const answer = await giveDependencies(at, failingInstall(at, "ERR_PNPM_META_FETCH_FAIL"));
  assert.match(String(answer), /`pnpm install` of the pull request's own pnpm-lock\.yaml failed in .+ \(.+\), and it is not reviewed on the packages of /);
  assert.equal(existsSync(join(at.tree, "node_modules/yaml")), false);
  assert.ok(hasOwnPackages(at.tree), "its store is kept, so the next try goes on from it");
});

test("a changed ui/ lockfile alone is refused too when the install fails", async () => {
  const at = failingWorld({ tree: LOCK_OF_WEB, clone: LOCK_OF_WEB });
  write(join(at.tree, "ui/pnpm-lock.yaml"), "changed");
  assert.equal(typeof await giveDependencies(at, failingInstall(at, "ERR_PNPM_META_FETCH_FAIL")), "string");
});

test("a changed lockfile with a package no registry holds starts on the clone's packages with the note it has today", async () => {
  const at = failingWorld({ tree: LOCK_OF_WEB, clone: "older", declared: "unpublished" });
  const answer = await giveDependencies(at, failingInstall(at, "ERR_PNPM_FETCH_404  unpublished is not in the npm registry"));
  assert.match((answer as InstallNote).note, /^Dependencies were NOT installed in this checkout: `unpublished` is declared/);
  assert.ok(existsSync(join(at.tree, "node_modules/yaml/index.js")));
  assert.equal(realpathSync(join(at.tree, "node_modules/@acme/x")), realpathSync(join(at.tree, "packages/x")), "its own source is still the tree's");
  assertNothingLeft(at);
});

test("a package directory or a cache committed as a link into the clone is not cleared or written through", async () => {
  const at = lockfiles({ tree: "importers:\n\n  packages/x: {}\n\n  ../../clone: {}\n", installed: "older" });
  for (const file of ["packages/x/package.json", "packages/x/node_modules/dep/index.js", "node_modules/.cache/kept"]) write(join(at.clone, file), "{\"name\":\"x\"}");
  mkdirSync(join(at.tree, "packages"));
  mkdirSync(join(at.tree, "node_modules"));
  symlinkSync(join(at.clone, "packages/x"), join(at.tree, "packages/x"));
  symlinkSync(join(at.clone, "node_modules/.cache"), join(at.tree, "node_modules/.cache"));
  const before = stateOf(at.clone);
  assert.equal(await giveDependencies(at, async () => {}), null);
  assert.deepEqual(stateOf(at.clone), before);
  assert.ok(hasOwnPackages(at.tree));
});

test("a store or runtime directory committed as a link into the clone is replaced, never written through", async () => {
  const at = lockfiles({ tree: "a", installed: "b" });
  mkdirSync(join(at.clone, "src"));
  mkdirSync(join(at.tree, "node_modules/.cache"), { recursive: true });
  for (const name of ["pnpm-store", "run"]) symlinkSync(join(at.clone, "src"), join(at.tree, "node_modules/.cache", name));
  const storing: TreeInstallAsync = async ({ args }) => write(join(args.at(-1)!, "v11/file"));
  assert.equal(await giveDependencies(at, storing), null);
  assert.deepEqual(readdirSync(join(at.clone, "src")), []);
  assert.ok(existsSync(join(at.tree, STORE, "v11/file")) && lstatSync(join(at.tree, "node_modules/.cache/run")).isDirectory());
});

test("a fallback install that supplies the pinned packages after all says nothing of the clone's", async () => {
  const at = failingWorld({ tree: LOCK_OF_WEB, clone: LOCK_OF_WEB, declared: "added" });
  const onlyHostStore: TreeInstallAsync = async ({ args }) => {
    if (args.includes("--store-dir")) throw new Error("ERR_PNPM_META_FETCH_FAIL");
    write(join(at.tree, "node_modules/added/index.js"));
    write(join(at.tree, "node_modules/.pnpm/lock.yaml"), LOCK_OF_WEB);
  };
  assert.equal(await giveDependencies(at, onlyHostStore), null);
});

test("a node_modules that cannot be made ready is a refusal of the packages, not a throw", async () => {
  const at = lockfiles({ tree: "a", installed: "b" });
  write(join(at.tree, "node_modules"), "a file");
  assert.match(String(await giveDependencies(at, async () => {})), /^could not make .+\/node_modules ready: ENOTDIR/);
});

test("a later head with no lockfile goes back to links, and leaves no package or store of its own", async () => {
  const at = failingWorld({ tree: "a", clone: "older" });
  assert.equal(await giveDependencies(at, async () => { write(join(at.tree, "node_modules/own/index.js")); }), null);
  assert.ok(hasOwnPackages(at.tree), "CONTROL: it had its own");
  rmSync(join(at.tree, "pnpm-lock.yaml"));
  assert.equal(await giveDependencies(at, async () => { throw new Error("no install was expected"); }), null);
  assert.equal(realpathSync(join(at.tree, "node_modules/yaml")), realpathSync(join(at.clone, "node_modules/yaml")));
  for (const left of [STORE, "node_modules/own"]) assert.equal(existsSync(join(at.tree, left)), false, left);
});

test("a lockfile that quotes the root's key does not clear the reviewer's cache", async () => {
  const at = failingWorld({ tree: "importers:\n\n  '.':\n    dependencies: {}\n", clone: "older" });
  assert.equal(await giveDependencies(at, async () => {}), null);
  assert.ok(existsSync(join(at.tree, "node_modules/.cache/app-tokens/reviewer.token")));
});

test("the ui/ package is installed from the tree's own store, and a workspace still has the clone's .venv", async () => {
  const at = lockfiles({ tree: "a", installed: "b", treeUi: "u" });
  write(join(at.tree, "ui/package.json"), "{}");
  write(join(at.tree, "packages/x/package.json"), JSON.stringify({ name: "@acme/x" }));
  write(join(at.clone, ".venv/pyvenv.cfg"));
  const calls: string[] = [];
  assert.equal(await giveDependencies(at, async ({ cwd, args }) => { calls.push(`${cwd} ${args.join(" ")}`); }), null);
  const storeArguments = `install --frozen-lockfile --ignore-scripts --store-dir ${at.tree}/${STORE}`;
  assert.deepEqual(calls, [`${at.tree} ${storeArguments}`, `${at.tree}/ui ${storeArguments}`]);
  assert.equal(realpathSync(join(at.tree, ".venv")), realpathSync(join(at.clone, ".venv")));
});

test("the reviewer's environment names the tree's own store and a private runtime directory, and neither for a linked tree", async () => {
  const at = lockfiles({ tree: "a", installed: "a" });
  const names = ["npm_config_store_dir", "pnpm_config_store_dir", "XDG_RUNTIME_DIR"];
  const ownOf = () => names.map((name) => reviewerEnvironment(SESSION, {}, at.tree)[name]);
  assert.equal(await giveDependencies(at, async () => {}), null);
  assert.deepEqual(ownOf(), [undefined, undefined, undefined]);
  write(join(at.tree, "pnpm-lock.yaml"), "b");
  assert.equal(await giveDependencies(at, async () => {}), null);
  const runtime = join(at.tree, "node_modules/.cache/run");
  assert.deepEqual(ownOf(), [join(at.tree, STORE), join(at.tree, STORE), runtime]);
  assert.equal(statSync(runtime).mode & 0o777, 0o700);
});

test("an unchanged lockfile links the clone's packages into the tree, asks for no install and writes nothing to the clone", async () => {
  const at = lockfiles({ tree: "a", installed: "a" });
  write(join(at.clone, "node_modules/yaml/index.js"));
  write(join(at.tree, "package.json"), JSON.stringify({ dependencies: { yaml: "1" } }));
  const before = stateOf(at.clone);
  assert.equal(await giveDependencies(at, refuseInstall), null);
  assert.equal(realpathSync(join(at.tree, "node_modules/yaml")), realpathSync(join(at.clone, "node_modules/yaml")));
  assert.deepEqual(stateOf(at.clone), before);
});
