// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- git runs in a remote this file builds; the dependency installs and the services are stand-ins (`update-fixture.ts`)
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { didUpdate, UpdateRefusal } from "../update.ts";
import { currentVersionName } from "../tool-copy/tool-install.ts";
import { updateFixture } from "./update-fixture.ts";
import { bsdtarLikeExec } from "../fixtures/release-server.ts";
import { publishMemoryUiAsset, startMemoryReleaseServer } from "./release-server-memory.ts";
import { swapCurrent, uiBuildReleased } from "../tool-copy/tool-install.ts";

/** A release that ships its UI build: update fetches it, verifies it and unpacks it into the version folder before the version becomes current. */
const SHIPS = { shipsUiBuild: true };

const versionDir = (f: { tool: string }, name: string) => join(f.tool, "versions", name);
const versionNames = (f: { tool: string }) => readdirSync(join(f.tool, "versions")).toSorted();

/** Every file under `dir` with its content's hash: what "byte-identical" compares. */
function treeOf(dir: string): Record<string, string> {
  return Object.fromEntries(readdirSync(dir, { recursive: true, encoding: "utf8" }).toSorted().map((path) => {
    const file = join(dir, path);
    return [path, statSync(file).isDirectory() ? "dir" : createHash("sha256").update(readFileSync(file)).digest("hex")];
  }));
}

test("A11-191: update downloads the UI build of the release it moves to, verifies it, and has it in the version folder BEFORE current moves", async () => {
  const made = await shippingInstalledAt("0.1.0");
  const { rig, server } = made;
  shipRelease(made, "0.2.0");
  rig.said.length = 0;
  const atSwap: boolean[] = [];
  assert.equal(didUpdate({ version: undefined, channel: "release" }, rig.deps({ swap: (name) => { atSwap.push(existsSync(join(versionDir(rig, name), "ui-build", "index.html"))); swapCurrent(rig.tool, name); } })), true);
  assert.deepEqual(atSwap, [true], "the build was in the folder when current was pointed at it");
  assert.equal(currentVersionName(rig.tool), "v0.2.0");
  assert.equal(readFileSync(join(versionDir(rig, "v0.2.0"), "ui-build", "index.html"), "utf8"), "<title>v0.2.0</title>\n");
  assert.ok(rig.said.includes("atomaut update: ✓ UI build for v0.2.0 installed (2 files)"), rig.said.join("\n"));
  assert.deepEqual(server.requests(), ["/v0.2.0/atomaut-ui-v0.2.0.tar.gz.sha256", "/v0.2.0/atomaut-ui-v0.2.0.tar.gz.sha256", "/v0.2.0/atomaut-ui-v0.2.0.tar.gz"], "the checksum is asked for once to see the release is released, then fetched with its tarball");
});

test("A11-191: a release before the marker installs as it always did: no request is made and no ui-build is made", async () => {
  const { rig, server } = await shipping();
  rig.release("0.1.0");
  rig.release("0.2.0");
  assert.equal(didUpdate({ version: undefined, channel: "release" }, rig.deps()), true);
  assert.equal(currentVersionName(rig.tool), "v0.2.0");
  assert.deepEqual(server.requests(), []);
  assert.equal(existsSync(join(versionDir(rig, "v0.2.0"), "ui-build")), false);
  didUpdate({ version: undefined, channel: "release" }, rig.deps());
  assert.deepEqual(server.requests(), [], "and the update that finds nothing newer asks for nothing either");
});

/** v0.1.0 installed, v0.2.0 released with its build, and v0.3.0 cut with no build attached yet. */
async function installedWithLateRelease() {
  const made = await shippingInstalledAt("0.1.0");
  shipRelease(made, "0.2.0");
  made.rig.release("0.3.0", "a fix", SHIPS);
  return made;
}

/**
 * CI cutting `version` with a UI build: the release, and its build attached to it.
 * @param parts the install and the attach function of a shipping fixture
 * @param parts.rig the update fixture the release is cut in
 * @param parts.attach attaches a release's UI build, by its tag
 * @param version the release's version, without its "v"
 */
function shipRelease({ rig, attach }: Pick<Awaited<ReturnType<typeof shipping>>, "rig" | "attach">, version: string): void {
  rig.release(version, "a fix", SHIPS);
  attach(`v${version}`);
}

/** An update fixture whose UI builds come from a stand-in for GitHub's downloads: `attach(tag)` is CI attaching that release's build.
 * @param states the states the fixture's services start in
 */
async function shipping(states: Parameters<typeof updateFixture>[0] = { states: { instance: "running" } }) {
  const rig = updateFixture(states);
  const server = await startMemoryReleaseServer(join(rig.root, "releases"));
  rig.fetchUiFrom(server.url);
  const attach = (tag: string) => publishMemoryUiAsset(server.root, tag, distFor(rig.root, tag));
  return { rig, server, attach };
}

/**
 * A UI build for `tag`, whose page says which release it is.
 * @param root the folder the build goes into
 * @param tag the release tag the page names
 */
function distFor(root: string, tag: string): string {
  const dist = join(root, `dist-${tag}`);
  mkdirSync(join(dist, "_astro"), { recursive: true });
  writeFileSync(join(dist, "index.html"), `<title>${tag}</title>\n`);
  writeFileSync(join(dist, "_astro", "app.js"), `console.log("${tag}");\n`);
  return dist;
}

/** `shipping()` with `version` installed and current, running from its folder; it ships a UI build, attached, when `ships` is true. */
async function shippingInstalledAt(version: string, { ships = false }: { ships?: boolean } = {}) {
  const made = await shipping();
  made.rig.release(version, "a fix", ships ? SHIPS : {});
  if (ships) made.attach(`v${version}`);
  didUpdate({ version: undefined, channel: "release" }, made.rig.deps());
  made.rig.runFromVersion(`v${version}`);
  return made;
}

test("A11-284: a release whose declared build is not attached yet is not released: the update stays on the current version without an error, restarts nothing, and moves once the build is attached", async () => {
  const { rig, server, attach } = await shippingInstalledAt("0.1.0");
  rig.states.ui = "running";
  rig.release("0.2.0", "a fix", SHIPS);
  for (const record of [rig.installs, rig.restarted, rig.said, rig.statuses]) record.length = 0;
  assert.equal(didUpdate({ version: undefined, channel: "release" }, rig.deps()), false);
  assert.equal(currentVersionName(rig.tool), "v0.1.0");
  assert.deepEqual(versionNames(rig), ["v0.1.0"], "no v0.2.0 and no .partial is left");
  assert.deepEqual(rig.installs, [], "the dependency install is not spent on it");
  assert.deepEqual(rig.restarted, [], "no service restarts onto a version without its build");
  assert.ok(rig.said.includes("atomaut update: v0.2.0 has not attached its UI build yet, so it is not released until it has; atomaut stays at v0.1.0 and the next update tries again"), rig.said.join("\n"));
  assert.deepEqual(rig.errors, []);
  assert.deepEqual(rig.statuses.map(({ installed, latest }) => [installed, latest]), [["v0.1.0", "v0.1.0"]], "the status reports no release newer than the installed one");
  assert.deepEqual(server.requests(), ["/v0.2.0/atomaut-ui-v0.2.0.tar.gz.sha256"], "one probe, and no download");
  attach("v0.2.0");
  rig.said.length = 0;
  assert.equal(didUpdate({ version: undefined, channel: "release" }, rig.deps()), true);
  assert.equal(currentVersionName(rig.tool), "v0.2.0");
  assert.deepEqual(rig.restarted, ["instance", "ui"], "the services restart once, after the build is in place");
  assert.equal(readFileSync(join(versionDir(rig, "v0.2.0"), "ui-build", "index.html"), "utf8"), "<title>v0.2.0</title>\n");
  assert.equal(rig.said.some((line) => /not released/.test(line)), false);
});

test("A11-284: only the release whose build is late is skipped: the update moves to the newest release that has its build", async () => {
  const { rig } = await installedWithLateRelease();
  rig.said.length = 0;
  rig.statuses.length = 0;
  assert.equal(didUpdate({ version: undefined, channel: "release" }, rig.deps()), true);
  assert.equal(currentVersionName(rig.tool), "v0.2.0");
  assert.ok(rig.said.includes("atomaut update: v0.3.0 has not attached its UI build yet, so it is not released until it has; the next update tries again"), rig.said.join("\n"));
  assert.deepEqual(rig.statuses.map(({ installed, latest }) => [installed, latest]), [["v0.2.0", "v0.2.0"]]);
});

test("A11-284: the walk stops at the installed version and never asks about it, and a release before the marker is released without a request", async () => {
  const { rig, server } = await shippingInstalledAt("0.1.0", { ships: true });
  const before = server.requests().length;
  rig.release("0.2.0", "a fix", SHIPS);
  assert.equal(didUpdate({ version: undefined, channel: "release" }, rig.deps()), false);
  assert.deepEqual(server.requests().slice(before), ["/v0.2.0/atomaut-ui-v0.2.0.tar.gz.sha256"], "v0.2.0 is asked about, and the installed v0.1.0 is not");
  rig.release("0.3.0");
  assert.equal(didUpdate({ version: undefined, channel: "release" }, rig.deps()), true);
  assert.equal(currentVersionName(rig.tool), "v0.3.0");
  assert.equal(server.requests().length, before + 1, "v0.3.0 declares no build, so no request was made for it");
});

test("A11-284: every 404 is not released, however long ago the tag was cut: the update stays put and exits 0 until the build is attached", async () => {
  const { rig, attach } = await shippingInstalledAt("0.1.0");
  rig.release("0.2.0", "a fix", SHIPS);
  rig.state.now = Date.now() + 48 * 3600e3;
  assert.equal(didUpdate({ version: undefined, channel: "release" }, rig.deps()), false);
  assert.equal(currentVersionName(rig.tool), "v0.1.0");
  assert.deepEqual(rig.errors, []);
  attach("v0.2.0");
  assert.equal(didUpdate({ version: undefined, channel: "release" }, rig.deps()), true);
  assert.equal(currentVersionName(rig.tool), "v0.2.0");
});

test("A11-284: an installed version that is not one of the tags is not walked: the newest tag is targeted, and a missing build fails as before, never a move to an older release", async () => {
  const { rig } = await installedWithLateRelease();
  rig.runFromVersion("v0.9.9");
  rmSync(join(rig.tool, "current"), { force: true });
  rig.said.length = 0;
  assert.throws(() => didUpdate({ version: undefined, channel: "release" }, rig.deps()), (err: Error) => err instanceof UpdateRefusal && /not moved to v0\.3\.0, because building it failed/.test(err.message));
  assert.equal(rig.said.some((line) => /not released/.test(line)), false);
});

test("A11-284: a version folder that already holds its build is released whatever the release answers now", async () => {
  const { rig, server } = await shippingInstalledAt("0.1.0", { ships: true });
  const ui = { releases: () => server.url, exec: rig.world.exec };
  assert.equal(uiBuildReleased({ tool: rig.tool, tag: "v0.1.0", ui }), "attached");
  rmSync(join(server.root, "v0.1.0"), { recursive: true });
  assert.equal(uiBuildReleased({ tool: rig.tool, tag: "v0.1.0", ui }), "attached", "the asset is gone, the folder has its build");
  assert.equal(uiBuildReleased({ tool: rig.tool, tag: "v0.7.0", ui }), "not-yet", "a folder that is not there is asked for");
});

test("A11-284: a probe that cannot tell (HTTP 503, no server) is not 'not released': the tag is targeted and the build fails the update as before, with current unchanged", async () => {
  for (const breakServer of [({ rig, server }: Awaited<ReturnType<typeof shipping>>) => rig.fetchUiFrom(server.url, () => "503"), ({ rig }: Awaited<ReturnType<typeof shipping>>) => rig.fetchUiFrom("http://127.0.0.1:1/dl")]) {
    await assertBuildFailureKeepsCurrent(breakServer);
  }
});

async function assertBuildFailureKeepsCurrent(breakServer: (made: Awaited<ReturnType<typeof shipping>>) => void): Promise<void> {
  const made = await shippingInstalledAt("0.1.0");
  made.rig.release("0.2.0", "a fix", SHIPS);
  breakServer(made);
  assert.throws(() => didUpdate({ version: undefined, channel: "release" }, made.rig.deps()), (err: Error) => err instanceof UpdateRefusal && /^atomaut stays at v0\.1\.0, not moved to v0\.2\.0, because building it failed: UI build download failed/.test(err.message));
  assert.equal(currentVersionName(made.rig.tool), "v0.1.0");
}

test("A11-284: a version named with --version is not walked: an unattached one is refused as before and current stays", async () => {
  const { rig } = await shippingInstalledAt("0.1.0");
  rig.release("0.2.0", "a fix", SHIPS);
  rig.installs.length = 0;
  assert.throws(() => didUpdate({ version: "v0.2.0", channel: "release" }, rig.deps()), (err: Error) => err instanceof UpdateRefusal && /stays at v0\.1\.0, not moved to v0\.2\.0.*v0\.2\.0 has not attached its UI build yet \(CI attaches it a few minutes after the release\)/.test(err.message));
  assert.equal(currentVersionName(rig.tool), "v0.1.0");
  assert.deepEqual(versionNames(rig), ["v0.1.0"], "no v0.2.0 and no .partial is left");
  assert.deepEqual(rig.installs, [], "the missing build is found before pnpm runs");
});

test("A11-191: a checksum that does not match fails the move, leaves current where it was, and leaves no folder", async () => {
  const { rig, attach } = await shippingInstalledAt("0.1.0");
  rig.release("0.2.0", "a fix", SHIPS);
  const { checksum } = attach("v0.2.0");
  writeFileSync(checksum, `${"0".repeat(64)}  atomaut-ui-v0.2.0.tar.gz\n`);
  assert.throws(() => didUpdate({ version: undefined, channel: "release" }, rig.deps()), /because building it failed: UI build checksum failed: atomaut-ui-v0\.2\.0\.tar\.gz did not match its checksum, so it was not installed/);
  assert.equal(currentVersionName(rig.tool), "v0.1.0");
  assert.deepEqual(versionNames(rig), ["v0.1.0"]);
});

test("A11-191: the update that finds nothing newer completes the current folder's missing build, which is how the first release that ships one gets it (its install was made by an update that did not know)", async () => {
  const made = await shippingInstalledAt("0.1.0");
  const { rig, server } = made;
  shipRelease(made, "0.2.0");
  rig.state.inUse = [versionDir(rig, "v0.1.0")];
  didUpdate({ version: undefined, channel: "release" }, rig.deps());
  rmSync(join(versionDir(rig, "v0.2.0"), "ui-build"), { recursive: true });
  const others = treeOf(versionDir(rig, "v0.1.0"));
  rig.said.length = 0;
  assert.equal(didUpdate({ version: undefined, channel: "release" }, rig.deps()), false);
  assert.deepEqual(rig.said.slice(0, 2), ["atomaut is at v0.2.0: nothing newer", "atomaut update: ✓ UI build for v0.2.0 installed (2 files)"]);
  assert.equal(readFileSync(join(versionDir(rig, "v0.2.0"), "ui-build", "index.html"), "utf8"), "<title>v0.2.0</title>\n");
  assert.deepEqual(treeOf(versionDir(rig, "v0.1.0")), others, "no other folder was touched");
  assert.equal(currentVersionName(rig.tool), "v0.2.0");
  const asked = server.requests().length;
  rig.said.length = 0;
  didUpdate({ version: undefined, channel: "release" }, rig.deps());
  assert.deepEqual(rig.said, ["atomaut is at v0.2.0: nothing newer", "atomaut update: the UI build of v0.2.0 is in place"], "once it has its build, an update asks for nothing, and says the build is in place");
  assert.equal(server.requests().length, asked);
});

test("A11-266: a build that cannot be fetched for the folder that is already current fails the update, after the status is written and the upkeep has run", async () => {
  const { rig } = await shippingInstalledAt("0.1.0", { ships: true });
  rmSync(join(versionDir(rig, "v0.1.0"), "ui-build"), { recursive: true });
  rmSync(join(rig.root, "releases", "v0.1.0"), { recursive: true });
  rig.statuses.length = 0;
  const upkeep: string[] = [];
  const refusal = (err: Error) => err instanceof UpdateRefusal && err.message === "atomaut is at v0.1.0, but it has no UI build, so the board shows \"The UI build is missing\": UI build download failed: v0.1.0 has not attached its UI build yet (CI attaches it a few minutes after the release), so it is not installed; the next update tries again";
  assert.throws(() => didUpdate({ version: undefined, channel: "release" }, rig.deps({ upkeep: () => { upkeep.push("ran"); return []; } })), refusal);
  assert.equal(currentVersionName(rig.tool), "v0.1.0");
  assert.equal(rig.statuses.length, 1, "the status file was written before the refusal");
  assert.deepEqual(upkeep, ["ran"], "the plugins' upkeep ran");
  assert.deepEqual(versionNames(rig), ["v0.1.0"], "no staging folder is left");
});

/** A declared build that cannot be fetched fails the update, naming the step and the error, and leaves current where it was. */
const DOWNLOADS: readonly (readonly [string, (shipped: Awaited<ReturnType<typeof shipping>>) => void, RegExp])[] = [
  ["a 503", ({ rig, server }) => rig.fetchUiFrom(server.url, () => "503"), /because building it failed: UI build download failed: .*atomaut-ui-v0\.2\.0\.tar\.gz\.sha256 could not be downloaded \(HTTP 503\)/],
  ["no server", ({ rig }) => rig.fetchUiFrom("http://127.0.0.1:1/dl"), /because building it failed: UI build download failed: http:\/\/127\.0\.0\.1:1\/dl\/v0\.2\.0\/atomaut-ui-v0\.2\.0\.tar\.gz\.sha256 could not be downloaded \(.*[Cc]onnect/],
];

for (const [label, breakServer, message] of DOWNLOADS) {
  test(`A11-266: ${label} fails the update, naming the step and the error, and leaves current, the folders and the services alone`, async () => {
    const made = await shippingInstalledAt("0.1.0");
    made.rig.release("0.2.0", "a fix", SHIPS);
    breakServer(made);
    made.rig.restarted.length = 0;
    assert.throws(() => didUpdate({ version: undefined, channel: "release" }, made.rig.deps()), (err: Error) => err instanceof UpdateRefusal && message.test(err.message));
    assert.equal(currentVersionName(made.rig.tool), "v0.1.0");
    assert.deepEqual(versionNames(made.rig), ["v0.1.0"], "no v0.2.0, no .partial, no ui-build");
    assert.deepEqual(made.rig.restarted, [], "nothing was restarted on a version that did not become current");
  });
}

test("A11-266: a nothing-newer update whose build is missing and whose server cannot be reached fails too", async () => {
  const { rig } = await shippingInstalledAt("0.1.0", { ships: true });
  rmSync(join(versionDir(rig, "v0.1.0"), "ui-build"), { recursive: true });
  rig.fetchUiFrom("http://127.0.0.1:1/dl");
  assert.throws(() => didUpdate({ version: undefined, channel: "release" }, rig.deps()), (err: Error) => err instanceof UpdateRefusal && /^atomaut is at v0\.1\.0, but it has no UI build.*UI build download failed: http:\/\/127\.0\.0\.1:1\/dl\/v0\.1\.0\//.test(err.message));
  assert.equal(currentVersionName(rig.tool), "v0.1.0");
});

test("A11-266: a folder that is built and in place, but declares a UI build and has none, is never pointed at by current", async () => {
  const { rig } = await shippingInstalledAt("0.1.0");
  rig.release("0.2.0", "a fix", SHIPS);
  const folder = versionDir(rig, "v0.2.0");
  mkdirSync(join(folder, "src"), { recursive: true });
  writeFileSync(join(folder, "src", "bin.ts"), "// atomaut 0.2.0\n");
  writeFileSync(join(folder, "package.json"), `${JSON.stringify({ name: "atomaut", version: "0.2.0", atomaut: SHIPS })}\n`);
  assert.throws(() => swapCurrent(rig.tool, "v0.2.0"), /^Error: versions\/v0\.2\.0 declares a UI build and has none, so current stays where it is$/);
  assert.equal(currentVersionName(rig.tool), "v0.1.0");
});

test("A11-266: a swap that is refused fails the update as a refusal that says current stayed, and nothing restarts", async () => {
  const { rig } = await shippingInstalledAt("0.1.0");
  rig.release("0.2.0");
  rig.restarted.length = 0;
  const refusing = rig.deps({ swap: () => { throw new Error("versions/v0.2.0 declares a UI build and has none, so current stays where it is"); } });
  assert.throws(() => didUpdate({ version: undefined, channel: "release" }, refusing), (err: Error) => err instanceof UpdateRefusal && /^atomaut stays at v0\.1\.0, not moved to v0\.2\.0, because current could not be moved to it: versions\/v0\.2\.0 declares a UI build and has none/.test(err.message));
  assert.deepEqual(rig.restarted, []);
  assert.equal(currentVersionName(rig.tool), "v0.1.0");
});

test("A11-266: on macOS (launchd services, bsdtar), an update installs ui-build/ before current moves, and prints the line for it with its file count", async () => {
  const { rig, server, attach } = await shipping({ states: { instance: "running", ui: "running" }, platform: "darwin" });
  rig.fetchUiFrom(server.url, bsdtarLikeExec([], rig.world.exec));
  rig.release("0.1.0");
  didUpdate({ version: undefined, channel: "release" }, rig.deps());
  rig.runFromVersion("v0.1.0");
  rig.release("0.2.0", "a fix", SHIPS);
  attach("v0.2.0");
  rig.said.length = 0;
  rig.restarted.length = 0;
  const atSwap: boolean[] = [];
  assert.equal(rig.services.platform, "darwin");
  assert.equal(didUpdate({ version: undefined, channel: "release" }, rig.deps({ swap: (name) => { atSwap.push(existsSync(join(versionDir(rig, name), "ui-build", "index.html"))); swapCurrent(rig.tool, name); } })), true);
  assert.deepEqual(atSwap, [true], "ui-build/index.html was in the folder when current was pointed at it");
  assert.equal(readFileSync(join(versionDir(rig, "v0.2.0"), "ui-build", "_astro", "app.js"), "utf8"), "console.log(\"v0.2.0\");\n");
  assert.deepEqual(rig.said.filter((line) => /UI build/.test(line)), ["atomaut update: ✓ UI build for v0.2.0 installed (2 files)"]);
  assert.ok(rig.said.indexOf("atomaut update: ✓ UI build for v0.2.0 installed (2 files)") < rig.said.findIndex((line) => line.startsWith("atomaut v0.2.0 is current")), "the UI line comes before 'is current'");
  assert.deepEqual(rig.restarted, ["instance", "ui"]);
  assert.deepEqual(rig.errors, []);
});

test("A11-191 pinning: a folder a run still names keeps its own build across an update, byte for byte, and the new folder has its own", async () => {
  const made = await shippingInstalledAt("0.1.0", { ships: true });
  const { rig } = made;
  const pinned = treeOf(versionDir(rig, "v0.1.0"));
  shipRelease(made, "0.2.0");
  rig.state.inUse = [versionDir(rig, "v0.1.0")];
  didUpdate({ version: undefined, channel: "release" }, rig.deps());
  assert.deepEqual(versionNames(rig), ["v0.1.0", "v0.2.0"], "the pruned set keeps the folder a run names");
  assert.deepEqual(treeOf(versionDir(rig, "v0.1.0")), pinned);
  assert.equal(readFileSync(join(versionDir(rig, "v0.1.0"), "ui-build", "index.html"), "utf8"), "<title>v0.1.0</title>\n");
  assert.equal(readFileSync(join(versionDir(rig, "v0.2.0"), "ui-build", "index.html"), "utf8"), "<title>v0.2.0</title>\n");
  rig.runFromVersion("v0.2.0");
  rig.state.inUse = [];
  rig.release("0.3.0");
  didUpdate({ version: undefined, channel: "release" }, rig.deps());
  assert.deepEqual(versionNames(rig), ["v0.2.0", "v0.3.0"], "v0.1.0, which no run names any more, is pruned with its build");
});

test("A11-191: the main channel has no Release, so it asks for nothing and says so", async () => {
  const { rig, server } = await shipping();
  rig.release("0.1.0", "a fix", SHIPS);
  rig.onMain("a commit on main");
  assert.equal(didUpdate({ version: undefined, channel: "main" }, rig.deps()), true);
  assert.equal(currentVersionName(rig.tool), rig.mainName());
  assert.deepEqual(server.requests(), []);
  assert.ok(rig.said.some((line) => /^atomaut update: main-[0-9a-f]{8} is not a release, so it has no UI build to fetch/.test(line)), rig.said.join("\n"));
});
