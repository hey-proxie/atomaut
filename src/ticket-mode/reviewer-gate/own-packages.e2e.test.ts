// eslint-disable-next-line clean-code/ai-no-inline-comments -- CI's acceptance job reads the next line only as a `//` comment (#827)
// no-token: none -- the real `pnpm` installs packages packed as local tarballs into temporary directories; nothing here reaches a registry, `git`, `herdr` or GitHub
/**
 * HEY-275 over the real `pnpm`, offline, with the clone made read-only once the board's own step is done, as it is for the reviewer's sandbox.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { realExecAsync } from "../../plugins/real-seams.ts";
import { pnpmCliInvocation } from "../../lib/npm-cli-executable.ts";
import { hasOwnPackages } from "./own-packages.ts";
import { emptyWorld, entriesOf, giveDependencies, refuseInstall, SESSION, stateOf, write } from "./own-packages.test.support.ts";
import { reviewerEnvironment } from "./reviewer-environment.ts";
import { defaultInstallAsync } from "./reviewer-start-async.ts";
import type { ReadOnlyWork, World } from "./own-packages.types.ts";

/** A clone installed at `dep` 1.0.0, and a tree whose lockfile pins `version`. */
async function installedWorld(version: string): Promise<World> {
  const at = emptyWorld();
  await workspace(at, at.clone, "1.0.0");
  await pnpm(at.clone, ["install", "--frozen-lockfile", "--store-dir", join(at.dir, "host-store")]);
  await workspace(at, at.tree, version);
  return at;
}

/** Lays in `root` a workspace of `at` whose root and `packages/x` depend on `dep` at `version`, a tarball in it, with its lockfile. */
async function workspace(at: World, root: string, version: string): Promise<void> {
  mkdirSync(join(root, "vendored"), { recursive: true });
  copyFileSync(packed(at, version), join(root, "vendored", `dep-${version}.tgz`));
  write(join(root, "pnpm-workspace.yaml"), "packages:\n  - packages/*\n");
  write(join(root, "package.json"), JSON.stringify({ name: "root", private: true, dependencies: { dep: `file:vendored/dep-${version}.tgz` } }));
  write(join(root, "packages", "x", "package.json"), JSON.stringify({ name: "@acme/x", version: "1.0.0", dependencies: { dep: `file:../../vendored/dep-${version}.tgz` } }));
  await pnpm(root, ["install", "--lockfile-only", "--store-dir", join(at.dir, "host-store")]);
}

/** The tarball of `dep` at `version`, packed once for the world `at`: a second one would hold other times, and so another integrity in the lockfile. */
function packed(at: World, version: string): string {
  const source = join(at.dir, `dep-${version}`);
  const tarball = `${source}.tgz`;
  if (existsSync(tarball)) return tarball;
  write(join(source, "package", "package.json"), JSON.stringify({ name: "dep", version, main: "index.js" }));
  write(join(source, "package", "index.js"), `module.exports = ${JSON.stringify(version)};\n`);
  execFileSync("tar", ["czf", tarball, "-C", source, "package"]);
  return tarball;
}

/**
 * Runs pnpm with `args` in `cwd`, with `env` over this process's; it fails the test when pnpm fails.
 * @param cwd the directory pnpm runs in
 * @param arguments_ the arguments pnpm is given
 * @param environment the variables set over this process's
 */
async function pnpm(cwd: string, arguments_: string[], environment: Record<string, string> = {}): Promise<void> {
  const { command, args: cliArguments } = pnpmCliInvocation(arguments_);
  const answer = await realExecAsync(command, cliArguments, { cwd, env: environment, timeoutMs: 60_000 });
  assert.equal(answer.status, 0, `pnpm ${arguments_.join(" ")}: ${answer.stdout}${answer.stderr}`);
}

/** Which version of `dep` a program in the directory `from` of the tree of `at` gets. */
const resolvedIn = (at: World, from = "."): string =>
  execFileSync(process.execPath, ["-p", "require('dep')"], { cwd: join(at.tree, from), encoding: "utf8" }).trim();

/**
 * Runs `work` while nothing under `dir` can be written, which is what the reviewer's sandbox makes of the clone.
 * @param directory the directory made read-only
 * @param work what runs meanwhile
 */
async function whileReadOnly(directory: string, work: ReadOnlyWork): Promise<void> {
  const directories = [directory, ...entriesOf(directory).filter((path) => lstatSync(path).isDirectory())];
  const allow = (mode: number) => { for (const path of directories) chmodSync(path, mode); };
  try {
    allow(0o555);
    await work();
  } finally {
    allow(0o755);
  }
}

/**
 * The files under `dir` that are also a file somewhere outside it: more links to the inode than `dir` holds.
 * @param directory the directory to look in
 */
function sharedOutside(directory: string): string[] {
  const files = entriesOf(directory).filter((path) => lstatSync(path).isFile());
  const inodes = files.map((path) => statSync(path).ino);
  return files.filter((path) => statSync(path).nlink !== inodes.filter((inode) => inode === statSync(path).ino).length);
}

test("unchanged lockfile: the tree is linked, no install runs, the acceptance runs without its install line, and nothing reaches the clone", async () => {
  const at = await installedWorld("1.0.0");
  const before = stateOf(at.clone);
  assert.equal(await giveDependencies(at, refuseInstall), null);
  await whileReadOnly(at.clone, () => assert.equal(resolvedIn(at), "1.0.0"));
  assert.equal(realpathSync(join(at.tree, "node_modules", "dep")), realpathSync(join(at.clone, "node_modules", "dep")));
  assert.deepEqual(stateOf(at.clone), before);
});

test("changed lockfile: the tree gets the version it pins, the acceptance's own `pnpm install` passes in it, and nothing reaches the clone", async () => {
  const at = await installedWorld("2.0.0");
  const before = stateOf(at.clone);
  assert.equal(await giveDependencies(at, defaultInstallAsync), null);
  for (const from of [".", "packages/x"]) assert.equal(resolvedIn(at, from), "2.0.0", from);
  await whileReadOnly(at.clone, async () => {
    await pnpm(at.tree, ["install", "--frozen-lockfile"], reviewerEnvironment(SESSION, {}, at.tree));
    assert.equal(resolvedIn(at), "2.0.0");
  });
  assert.deepEqual(stateOf(at.clone), before);
  assert.deepEqual(sharedOutside(join(at.tree, "node_modules")), [], "no file of the tree is a file of the clone or the host's store");
});

test("a tree linked at an earlier head loses its links before the install, and one with its own packages never goes back to links", async () => {
  const at = await installedWorld("1.0.0");
  assert.equal(await giveDependencies(at, defaultInstallAsync), null);
  assert.equal(hasOwnPackages(at.tree), false, "CONTROL: it was linked");
  const before = stateOf(at.clone);
  await workspace(at, at.tree, "2.0.0");
  assert.equal(await giveDependencies(at, defaultInstallAsync), null);
  assert.equal(resolvedIn(at, "packages/x"), "2.0.0");
  await workspace(at, at.tree, "1.0.0");
  assert.equal(await giveDependencies(at, defaultInstallAsync), null);
  assert.equal(resolvedIn(at), "1.0.0");
  assert.ok(realpathSync(join(at.tree, "node_modules", "dep")).startsWith(realpathSync(at.tree)), "the version the clone has too is the tree's own copy");
  assert.deepEqual(stateOf(at.clone), before);
});
