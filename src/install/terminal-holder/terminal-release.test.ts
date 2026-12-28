/**
 * No token: a plugin root and an agent-org home in a temporary directory.
 * @module
 */
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { byText } from "../../lib/text/by-text.ts";
import { missingPluginBuild, pluginRelease, stagedReleaseDirectory, stageRelease } from "./terminal-release.ts";
import { addRelease } from "./terminal-release-fixture.ts";

const ON_DISK = { exists: existsSync };

test("HEY-78: a release is found through the plugin's bin link, and is named for its folder", () => {
  const { root } = machine();
  addRelease(root, "0.5.17-bbbb");
  const release = addRelease(root, "0.5.16-aaaa");
  assert.deepEqual(pluginRelease(root, ON_DISK), { directory: realpathSync(release), name: "0.5.16-aaaa", launcher: true }, "the one the link names, not the newest in releases/");
  assert.deepEqual(missingPluginBuild(root, ON_DISK), [], "with no node_modules and no dist in the root");
});

test("HEY-78: a bin link that leads outside releases/ is no release", () => {
  const { root } = machine();
  const elsewhere = addRelease(temporaryDirectory("terminal-release-other-"), "0.5.16-aaaa");
  mkdirSync(join(root, ".ovis", "server", "releases"), { recursive: true });
  symlinkSync(elsewhere, join(root, ".ovis", "server", "bin"));
  assert.equal(pluginRelease(root, ON_DISK), null);
  assert.deepEqual(missingPluginBuild(root, ON_DISK), ["node_modules", "dist"], "the plugin is not built by it either, so what reports it built and what writes its unit agree");
  assert.equal(pluginRelease(machine().root, ON_DISK), null, "nor is a root with no .ovis at all");
});

test("HEY-78: a plain bin folder holding a release's files is no release: the plugin is then judged by node_modules and dist", () => {
  const { root } = machine();
  addRelease(root, "0.5.16-aaaa");
  const bin = join(root, ".ovis", "server", "bin");
  rmSync(bin);
  cpSync(join(root, ".ovis", "server", "releases", "0.5.16-aaaa"), bin, { recursive: true });
  assert.equal(pluginRelease(root, ON_DISK), null);
  assert.deepEqual(missingPluginBuild(root, ON_DISK), ["node_modules", "dist"]);
});

test("HEY-78: a release without its server or its browser client is none, and the root is then judged by node_modules and dist", () => {
  for (const file of ["ovis-server", "dist/index.html"]) assertBroken(file);
  const built = machine().root;
  for (const folder of ["node_modules", "dist"]) mkdirSync(join(built, folder));
  assert.deepEqual(missingPluginBuild(built, ON_DISK), [], "an old source build needs no release");
  assert.deepEqual(missingPluginBuild(machine().root, ON_DISK), ["node_modules", "dist"]);
});

/** Asserts that a release lacking `file` is not one. */
function assertBroken(file: string): void {
  const { root } = machine();
  rmSync(join(addRelease(root, "0.5.16-aaaa"), file));
  assert.equal(pluginRelease(root, ON_DISK), null, file);
  assert.deepEqual(missingPluginBuild(root, ON_DISK), ["node_modules", "dist"], file);
}

/** A temporary plugin root and an agent-org home, both empty. */
function machine() {
  const home = temporaryDirectory("terminal-release-home-");
  return { root: temporaryDirectory("terminal-release-root-"), home, env: { ATOMAUT_HOME: join(home, "agent-org") } };
}

test("HEY-78: the launcher is optional, as it is to the plugin's installer; a copy made without it is made again once the release has it", () => {
  const { root, home, env } = machine();
  const launcher = join(addRelease(root, "0.5.16-aaaa"), "bin", "ovis-launcher");
  rmSync(launcher);
  const without = present(pluginRelease(root, ON_DISK), "the installed plugin release on disk");
  assert.equal(without.launcher, false);
  assert.deepEqual(missingPluginBuild(root, ON_DISK), []);
  const staged = stageRelease(without, env, home);
  writeFileSync(launcher, "installed by a later repair", { mode: 0o755 });
  stageRelease(present(pluginRelease(root, ON_DISK), "the installed plugin release on disk"), env, home);
  assert.equal(readFileSync(join(staged, "bin", "ovis-launcher"), "utf8"), "installed by a later repair");
});

test("HEY-78: a checkout the plugin was told to run from source has no release, whatever the bin link names", () => {
  const { root } = machine();
  addRelease(root, "0.5.16-aaaa");
  writeFileSync(join(root, ".ovis", "server", "from-source"), "0.5.16\n");
  assert.equal(pluginRelease(root, ON_DISK), null);
  assert.deepEqual(missingPluginBuild(root, ON_DISK), ["node_modules", "dist"]);
});

test("HEY-78: the release is copied under the agent-org home once, and the copy outlives the plugin's folder", () => {
  const { root, home, env } = machine();
  addRelease(root, "0.5.16-aaaa");
  const release = present(pluginRelease(root, ON_DISK), "the installed plugin release on disk");
  const staged = stageRelease(release, env, home);
  assert.equal(staged, join(env.ATOMAUT_HOME, "terminal", "releases", "0.5.16-aaaa"));
  assert.equal(staged, stagedReleaseDirectory(env, home, release.name));
  assert.equal(statSync(join(staged, "bin", "ovis-launcher")).mode & 0o777, statSync(join(release.directory, "bin", "ovis-launcher")).mode & 0o777);
  writeFileSync(join(staged, "ovis-server"), "as copied the first time");
  assert.equal(stageRelease(release, env, home), staged);
  assert.equal(readFileSync(join(staged, "ovis-server"), "utf8"), "as copied the first time", "a whole copy is not copied again");
  rmSync(root, { recursive: true });
  assert.equal(readFileSync(join(staged, "bin", "ovis-pty-sidecar"), "utf8"), "0.5.16-aaaa bin/ovis-pty-sidecar");
});

test("HEY-78: a copy that is not whole is made again", () => {
  const { root, home, env } = machine();
  addRelease(root, "0.5.16-aaaa");
  const release = present(pluginRelease(root, ON_DISK), "the installed plugin release on disk");
  const staged = stageRelease(release, env, home);
  rmSync(join(staged, "dist"), { recursive: true });
  stageRelease(release, env, home);
  assert.equal(readFileSync(join(staged, "dist", "index.html"), "utf8"), "0.5.16-aaaa dist/index.html");
});

test("HEY-78: two copies are kept, the new one and the one used before it, and what a killed copy left goes", () => {
  const { root, home, env } = machine();
  const releases = join(env.ATOMAUT_HOME, "terminal", "releases");
  const stageNew = (name: string) => {
    addRelease(root, name);
    return stageRelease(present(pluginRelease(root, ON_DISK), "the installed plugin release on disk"), env, home);
  };
  const [first, second] = [stageNew("0.5.16-aaaa"), stageNew("0.5.17-bbbb")];
  for (const [path, seconds] of [[first, 2000], [second, 1000]] as const) utimesSync(path, seconds, seconds);
  const [abandoned, running] = [".stage-999999999", `.stage-${process.ppid}`];
  for (const stage of [abandoned, running]) mkdirSync(join(releases, stage));
  stageNew("0.5.18-cccc");
  assert.deepEqual(readdirSync(releases).toSorted(byText), [running, "0.5.16-aaaa", "0.5.18-cccc"], "the last used of the older two stays, whatever its version");
});
