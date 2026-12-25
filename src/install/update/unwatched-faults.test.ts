// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the releases are stood in for in memory; nothing reaches the network or starts a program
/** Faults of the updater that no test without a program caught: each case here stands for one that could stop a server or take a release that is not whole. */
import { test } from "node:test";
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { didUpdate } from "../update.ts";
import { didUpdate as update } from "../update.ts";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { buildVersion, currentVersionName, pruneVersions, swapCurrent } from "../tool-copy/tool-install.ts";
import { ensureUiBuild } from "./ui-asset.ts";
import { publishMemoryUiAsset, startMemoryReleaseServer } from "./release-server-memory.ts";
import { memoryWorld } from "./release-world-memory.ts";
import { readDrain } from "./update-drain.ts";
import { installed } from "./installed-rig-fixture.ts";
import type { RunDirectory } from "./index.types.ts";
import assert from "node:assert/strict";

const NEWEST = { version: undefined, channel: "release" } as const;
const OFFLINE = { releases: () => null, exec: () => { throw new Error("no network"); } };

test("while a release's dependencies install, versions/<tag> is not there yet, so a kill then leaves no folder that looks built", () => {
  const rig = installed();
  const folder = join(rig.tool, "versions", "v0.10.0");
  const seen: boolean[] = [];
  didUpdate(NEWEST, rig.deps({ build: (name, ref) => buildVersion({ tool: rig.tool, name, ref, ui: OFFLINE, unpacker: rig.world.exec, exec: (_file, _arguments, run) => { seen.push(existsSync(folder)); mkdirSync(join((run as RunDirectory).cwd, "node_modules")); } }) }));
  assert.deepEqual(seen, [false]);
  assert.equal(existsSync(join(folder, "src", "bin.ts")), true);
});

test("a half-unpacked folder that a killed build left is thrown away, not unpacked over", () => {
  const rig = installed();
  const partial = join(rig.tool, "versions", "v0.10.0.partial");
  mkdirSync(partial, { recursive: true });
  writeFileSync(join(partial, "stale.txt"), "half\n");
  assert.equal(didUpdate(NEWEST, rig.deps()), true);
  assert.equal(existsSync(join(rig.tool, "versions", "v0.10.0", "stale.txt")), false);
});

test("a tag whose tree holds no src/bin.ts is no release: the update refuses and current stays", () => {
  const rig = installed();
  rmSync(join(rig.work, "src", "bin.ts"));
  rig.world.commit(rig.work, "no program");
  rig.world.tag(rig.work, "v0.11.0");
  assert.throws(() => didUpdate(NEWEST, rig.deps()), /v0\.11\.0, because building it failed: refs\/tags\/v0\.11\.0 holds no src\/bin\.ts/);
  assert.equal(currentVersionName(rig.tool), "v0.1.0");
});

test("a dependency install that ends well and leaves no node_modules is a failed build", () => {
  const rig = installed();
  rig.deps().fetch("release");
  const built = buildVersion({ tool: rig.tool, name: "v0.10.0", ref: "refs/tags/v0.10.0", ui: OFFLINE, unpacker: rig.world.exec, exec: () => {} });
  assert.equal(built.state, "failed");
  assert.match(built.state === "failed" ? built.reason : "", /left no node_modules/);
  assert.equal(existsSync(join(rig.tool, "versions", "v0.10.0")), false);
});

const fetch = () => { throw new Error("Could not resolve host: github.com"); };

test("a fetch that failed is not \"nothing newer\": the update fails, says nothing of being current, and writes no status", () => {
  const rig = installed();
  assert.throws(() => didUpdate(NEWEST, rig.deps({ fetch })), /Could not resolve host/);
  assert.equal(currentVersionName(rig.tool), "v0.1.0");
  assert.deepEqual([rig.statuses, rig.said.filter((line) => /nothing newer/.test(line))], [[], []]);
});

test("the walk to the newest released release stops at the installed one, and never goes below it", () => {
  const rig = installed();
  didUpdate({ version: "v0.2.0", channel: "release" }, rig.deps());
  rig.runFromVersion("v0.2.0");
  const git = rig.deps().git;
  const declares = (commandArguments: string[]) => (commandArguments[0] === "show" && commandArguments[1]?.endsWith(":package.json") ? "{\"atomaut\":{\"shipsUiBuild\":true}}" : git(commandArguments));
  assert.equal(didUpdate(NEWEST, rig.deps({ git: declares, released: (tag) => (tag === "v0.1.0" ? "attached" : "not-yet"), completeUi: () => ({ state: "present", folder: "" }) })), false);
  assert.equal(currentVersionName(rig.tool), "v0.2.0");
});

test("current is never pointed at a version that is not built", () => {
  const rig = installed();
  assert.throws(() => swapCurrent(rig.tool, "v9.9.9"), /^Error: versions\/v9\.9\.9 is not built, so current stays where it is$/);
  assert.equal(currentVersionName(rig.tool), "v0.1.0");
});

test("a drain record that cannot be read is never taken for no drain", () => {
  const rig = installed();
  writeFileSync(rig.drainFile, "{ half");
  assert.equal(readDrain(rig.drainFile).kind, "unreadable");
});

test("while current has no UI build, the newest older release that has one is not removed", () => {
  const tool = tmpDir("update-fallback-");
  for (const name of ["v0.1.0", "v0.2.0", "v0.3.0"]) mkdirSync(join(tool, "versions", name), { recursive: true });
  mkdirSync(join(tool, "versions", "v0.1.0", "ui-build"));
  writeFileSync(join(tool, "versions", "v0.1.0", "ui-build", "index.html"), "<title>v0.1.0</title>\n");
  symlinkSync(join("versions", "v0.3.0"), join(tool, "current"), "dir");
  assert.deepEqual(pruneVersions({ tool, inUse: [], self: join(tool, "elsewhere") }), ["v0.2.0"]);
});

test("a UI tarball with no index.html is no build, whatever its checksum says", async () => {
  const root = tmpDir("update-no-index-");
  const server = await startMemoryReleaseServer(join(root, "releases"));
  const [distribution, folder] = [join(root, "dist"), join(root, "v0.2.0")];
  mkdirSync(distribution);
  mkdirSync(folder);
  writeFileSync(join(distribution, "app.js"), "1\n");
  writeFileSync(join(folder, "package.json"), "{\"atomaut\":{\"shipsUiBuild\":true}}\n");
  publishMemoryUiAsset(server.root, "v0.2.0", distribution);
  const step = ensureUiBuild({ folder, name: "v0.2.0", source: { releases: () => server.url, exec: memoryWorld().exec } });
  assert.match(step.state === "failed" ? step.reason : "", /UI build unpack failed: the tarball holds no index\.html/);
  assert.equal(existsSync(join(folder, "ui-build")), false);
});
