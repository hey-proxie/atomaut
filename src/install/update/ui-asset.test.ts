// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the downloads and `tar` are answered in this process (`release-server-memory.ts`); no program is started and nothing reaches GitHub
/** The stand-in's `curl` and `tar` are held to the real ones in `release-server-memory.e2e.test.ts`, and whole fetches with the real ones are in `ui-asset.e2e.test.ts`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { assetName } from "../../../scripts/ui-asset-program.ts";
import { bsdtarLikeExec, tarFailure } from "../fixtures/release-server.ts";
import type { ReleaseServer } from "../fixtures/release-server.types.ts";
import { memoryExec, publishMemoryUiAsset, startMemoryReleaseServer } from "./release-server-memory.ts";
import { doesDeclareUiBuild, doesDeclareUiBuildIn, ensureUiBuild, hasUiBuild, releasesUrl, uiAssetName, uiBuildAttached } from "./ui-asset.ts";
import { byText } from "../../lib/text/by-text.ts";
import type { FailureReason, SetUpOptions, UiSource, VersionFolderOptions } from "./ui-asset.types.ts";
import { swapCurrent } from "../tool-copy/tool-install.ts";

/**
 * A built UI as `astro build` leaves it: a page and a hashed file.
 * @param root the temporary root the build folder is made in
 */
function distributionOf(root: string): string {
  const distribution = join(root, "dist-five");
  mkdirSync(join(distribution, "_astro"), { recursive: true });
  writeFileSync(join(distribution, "index.html"), "<title>five</title>\n");
  writeFileSync(join(distribution, "_astro", "app.abc123.js"), "console.log(\"five\");\n");
  return distribution;
}

const serve = (root: string): Promise<ReleaseServer> => startMemoryReleaseServer(join(root, "releases"));

const refusing: UiSource["exec"] = (file, commandArguments) => {
  if (file === "curl") return memoryExec(file, commandArguments);
  throw tarFailure("tar: Error opening archive: Unrecognized archive format\ntar: Error exit delayed from previous errors.\n");
};

const writesNothing: UiSource["exec"] = () => "200";


const from = (server: ReleaseServer): UiSource => ({ releases: () => server.url, exec: memoryExec });

/**
 * A temporary root, the stand-in for GitHub, and a version folder named `name` that does (or not) declare a UI build.
 * @param name the version folder's name, such as `v0.5.0`
 * @param options the options of the version folder
 * @param options.shipsUiBuild whether the version folder declares a UI build
 */
async function setUp(name: string, { shipsUiBuild = true }: SetUpOptions = {}) {
  const root = temporaryDirectory("ui-asset-");
  const server = await serve(root);
  return { root, server, folder: versionFolder(root, name, { shipsUiBuild }) };
}

/**
 * A version folder as `buildVersion` has it: a `package.json` that declares a UI build or not.
 * @param root the temporary root the versions folder is made in
 * @param name the version folder's name, such as `v0.5.0`
 * @param options the options of the version folder
 * @param options.shipsUiBuild whether the package.json declares a UI build
 */
function versionFolder(root: string, name: string, { shipsUiBuild }: VersionFolderOptions): string {
  const folder = join(root, "versions", name);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "package.json"), `${JSON.stringify({ name: "atomaut", ...(shipsUiBuild ? { atomaut: { shipsUiBuild: true } } : {}) })}\n`);
  return folder;
}

test("the asset's name is the one scripts/ui-asset.ts packs and release.yml uploads", () => {
  assert.equal(uiAssetName("v0.12.0"), "atomaut-ui-v0.12.0.tar.gz");
  assert.equal(uiAssetName("v0.12.0"), assetName("v0.12.0"));
});

test("a release declares its UI build with atomaut.shipsUiBuild, and nothing else says so", () => {
  const root = temporaryDirectory("ui-asset-");
  assert.equal(doesDeclareUiBuild(versionFolder(root, "v0.1.0", { shipsUiBuild: true })), true);
  assert.equal(doesDeclareUiBuild(versionFolder(root, "v0.2.0", { shipsUiBuild: false })), false, "a release before the marker");
  assert.equal(doesDeclareUiBuild(join(root, "versions", "none")), false, "no package.json");
  const folder = versionFolder(root, "v0.3.0", { shipsUiBuild: false });
  mkdirSync(join(folder, "ui"));
  writeFileSync(join(folder, "package.json"), JSON.stringify({ atomaut: { shipsUiBuild: "yes" } }));
  assert.equal(doesDeclareUiBuild(folder), false, "a release that holds ui/ but does not declare a build (the tags between the UI's scaffold and the marker)");
});

test("A11-284: the marker is read from a package.json's text", () => {
  assert.equal(doesDeclareUiBuildIn('{"atomaut":{"shipsUiBuild":true}}'), true);
  assert.equal(doesDeclareUiBuildIn('{"atomaut":{"shipsUiBuild":"yes"}}'), false);
  assert.equal(doesDeclareUiBuildIn('{"name":"agent-org"}'), false);
  assert.equal(doesDeclareUiBuildIn("not json"), false);
});

test("A11-284: a release's build is attached when its checksum answers 200, not yet when it answers 404, and unknown for any other answer", async () => {
  const { root, server } = await setUp("v0.5.0");
  assert.equal(uiBuildAttached(from(server), "v0.5.0"), "not-yet", "404");
  assert.deepEqual(server.requests(), ["/v0.5.0/atomaut-ui-v0.5.0.tar.gz.sha256"], "it asks for the checksum, which is uploaded second");
  publishMemoryUiAsset(server.root, "v0.5.0", distributionOf(root));
  assert.equal(uiBuildAttached(from(server), "v0.5.0"), "attached", "200");
  assert.equal(uiBuildAttached({ releases: () => "http://x", exec: () => "500" }, "v0.5.0"), "unknown", "HTTP 500");
  assert.equal(uiBuildAttached({ releases: () => "http://127.0.0.1:1/dl", exec: memoryExec }, "v0.5.0"), "unknown", "no server");
  assert.equal(uiBuildAttached({ releases: () => null, exec: () => { throw new Error("must not run"); } }, "v0.5.0"), "unknown", "no releases address");
});

test("the releases URL is the override, else the repository's GitHub releases; any other repository has none", () => {
  const none = {};
  const github = "https://github.com/a11ign/agent-org/releases/download";
  for (const repository of ["https://github.com/a11ign/agent-org.git", "https://github.com/a11ign/agent-org", "https://github.com/a11ign/agent-org/", "git@github.com:a11ign/agent-org.git", "ssh://git@github.com/a11ign/agent-org.git"]) {
    assert.equal(releasesUrl(repository, none), github, repository);
  }
  assert.equal(releasesUrl("/srv/git/agent-org.git", none), null);
  assert.equal(releasesUrl("https://example.com/a11ign/agent-org.git", none), null);
  assert.equal(releasesUrl("https://github.com/a11ign", none), null);
  assert.equal(releasesUrl(null, none), null);
  assert.equal(releasesUrl("/srv/git/agent-org.git", { ATOMAUT_RELEASES_URL: "http://127.0.0.1:9/dl/" }), "http://127.0.0.1:9/dl");
  assert.equal(releasesUrl("https://github.com/a11ign/agent-org.git", { ATOMAUT_RELEASES_URL: "http://127.0.0.1:9/dl" }), "http://127.0.0.1:9/dl", "the override wins over a GitHub URL");
  assert.equal(releasesUrl("https://github.com/a11ign/agent-org.git", { ATOMAUT_RELEASES_URL: "" }), github, "an empty override is no override");
});

test("a declared release with its asset gets ui-build/ unpacked whole, and the download leaves nothing beside it", async () => {
  const { root, server, folder } = await setUp("v0.5.0");
  publishMemoryUiAsset(server.root, "v0.5.0", distributionOf(root));
  const step = ensureUiBuild({ folder, name: "v0.5.0", source: from(server) });
  assert.deepEqual(step, { state: "ok", said: "✓ UI build for v0.5.0 installed (2 files)" });
  assert.equal(readFileSync(join(folder, "ui-build", "index.html"), "utf8"), "<title>five</title>\n");
  assert.equal(readFileSync(join(folder, "ui-build", "_astro", "app.abc123.js"), "utf8"), "console.log(\"five\");\n");
  assert.equal(hasUiBuild(folder), true);
  assert.deepEqual(readdirSync(join(root, "versions")), ["v0.5.0"], "no staging folder is left");
  assert.deepEqual(readdirSync(folder).toSorted(byText), ["package.json", "ui-build"], "no ui-build.partial is left");
  assert.deepEqual(server.requests(), ["/v0.5.0/atomaut-ui-v0.5.0.tar.gz.sha256", "/v0.5.0/atomaut-ui-v0.5.0.tar.gz"]);
});

test("a release that declares no build asks for nothing: no request, no ui-build", async () => {
  const { server, folder } = await setUp("v0.2.0", { shipsUiBuild: false });
  assert.deepEqual(ensureUiBuild({ folder, name: "v0.2.0", source: from(server) }), { state: "ok" });
  assert.deepEqual(server.requests(), []);
  assert.equal(existsSync(join(folder, "ui-build")), false);
});

test("a folder that has its build is left alone, with no request", async () => {
  const { server, folder } = await setUp("v0.5.0");
  mkdirSync(join(folder, "ui-build"));
  writeFileSync(join(folder, "ui-build", "index.html"), "already here\n");
  assert.deepEqual(ensureUiBuild({ folder, name: "v0.5.0", source: from(server) }), { state: "ok", said: "the UI build of v0.5.0 is in place" });
  assert.deepEqual(server.requests(), []);
  assert.equal(readFileSync(join(folder, "ui-build", "index.html"), "utf8"), "already here\n");
});

test("a broken ui-build/ (no index.html) is replaced by the fetched build, and nothing is left beside it", async () => {
  const { root, server, folder } = await setUp("v0.5.0");
  publishMemoryUiAsset(server.root, "v0.5.0", distributionOf(root));
  mkdirSync(join(folder, "ui-build"));
  writeFileSync(join(folder, "ui-build", "stray.txt"), "half a build\n");
  assert.equal(ensureUiBuild({ folder, name: "v0.5.0", source: from(server) }).state, "ok");
  assert.equal(readFileSync(join(folder, "ui-build", "index.html"), "utf8"), "<title>five</title>\n");
  assert.equal(existsSync(join(folder, "ui-build", "stray.txt")), false, "the broken build is gone");
  assert.deepEqual(readdirSync(folder).toSorted(byText), ["package.json", "ui-build"], "no .partial or .old is left");
  assert.deepEqual(readdirSync(join(root, "versions")), ["v0.5.0"], "no staging folder is left");
});

test("a whole build another fetch placed while this one was unpacking is kept, not deleted (two fetches racing leave a build, not none)", async () => {
  const { root, server, folder } = await setUp("v0.5.0");
  publishMemoryUiAsset(server.root, "v0.5.0", distributionOf(root));
  const racing: UiSource = { releases: () => server.url, exec: (file, commandArguments) => {
    if (file !== "tar") return memoryExec(file, commandArguments);
    const out = memoryExec(file, commandArguments);
    mkdirSync(join(folder, "ui-build"), { recursive: true });
    writeFileSync(join(folder, "ui-build", "index.html"), "<title>the other fetch</title>\n");
    return out;
  } };
  assert.equal(ensureUiBuild({ folder, name: "v0.5.0", source: racing }).state, "ok");
  assert.equal(readFileSync(join(folder, "ui-build", "index.html"), "utf8"), "<title>the other fetch</title>\n", "the build that was whole is kept");
  assert.deepEqual(readdirSync(folder).toSorted(byText), ["package.json", "ui-build"], "this fetch's own unpack is cleared");
});

test("each fetch stages under its own name, so a leftover at another fetch's path is never touched", async () => {
  const { root, server, folder } = await setUp("v0.5.0");
  publishMemoryUiAsset(server.root, "v0.5.0", distributionOf(root));
  const others = [join(root, "versions", "v0.5.0.ui.other-1.partial"), join(folder, "ui-build.other-1.partial")];
  for (const other of others) mkdirSync(other, { recursive: true });
  assert.equal(ensureUiBuild({ folder, name: "v0.5.0", source: from(server) }).state, "ok");
  for (const other of others) assert.equal(existsSync(other), true, `${other} belongs to another fetch and is left`);
});

test("a declared release whose asset is not attached yet fails and says CI attaches it minutes after the release", async () => {
  const { root, server, folder } = await setUp("v0.5.0");
  const step = ensureUiBuild({ folder, name: "v0.5.0", source: from(server) });
  assert.equal(step.state, "failed");
  assert.match(step.state === "failed" ? step.reason : "", /^UI build download failed: v0\.5\.0 has not attached its UI build yet \(CI attaches it a few minutes after the release\), so it is not installed; the next update tries again$/);
  assert.equal(existsSync(join(folder, "ui-build")), false);
  assert.deepEqual(readdirSync(join(root, "versions")), ["v0.5.0"], "the failed fetch leaves no staging folder");
});

test("a checksum that does not match the tarball fails, and nothing is unpacked", async () => {
  const { root, server, folder } = await setUp("v0.5.0");
  const { checksum } = publishMemoryUiAsset(server.root, "v0.5.0", distributionOf(root));
  writeFileSync(checksum, `${"0".repeat(64)}  atomaut-ui-v0.5.0.tar.gz\n`);
  const step = ensureUiBuild({ folder, name: "v0.5.0", source: from(server) });
  assert.deepEqual(step, { state: "failed", reason: "UI build checksum failed: atomaut-ui-v0.5.0.tar.gz did not match its checksum, so it was not installed" });
  assert.equal(existsSync(join(folder, "ui-build")), false);
  assert.deepEqual(readdirSync(folder), ["package.json"]);
});

test("a checksum file that holds no digest is a mismatch, and so is a tarball changed after it was packed", async () => {
  const { root, server, folder } = await setUp("v0.5.0");
  const { tarball, checksum } = publishMemoryUiAsset(server.root, "v0.5.0", distributionOf(root));
  writeFileSync(checksum, "<html>not a checksum</html>\n");
  const source = from(server);
  const noDigest = ensureUiBuild({ folder, name: "v0.5.0", source });
  assert.match(String((noDigest as FailureReason).reason), /did not match its checksum/);
  publishMemoryUiAsset(server.root, "v0.5.0", distributionOf(root));
  writeFileSync(tarball, Buffer.concat([readFileSync(tarball), Buffer.from("tampered")]));
  const tampered = ensureUiBuild({ folder, name: "v0.5.0", source });
  assert.match(String((tampered as FailureReason).reason), /did not match its checksum/);
  assert.equal(existsSync(join(folder, "ui-build")), false);
});

test("a server error, and no server at all, fail naming the status or curl's own words", () => {
  const root = temporaryDirectory("ui-asset-");
  const folder = versionFolder(root, "v0.5.0", { shipsUiBuild: true });
  const failing: UiSource = { releases: () => "http://127.0.0.1:1/dl", exec: memoryExec };
  const refused = ensureUiBuild({ folder, name: "v0.5.0", source: failing });
  assert.equal(refused.state, "failed");
  assert.match(refused.state === "failed" ? refused.reason : "", /^UI build download failed: http:\/\/127\.0\.0\.1:1\/dl\/v0\.5\.0\/atomaut-ui-v0\.5\.0\.tar\.gz\.sha256 could not be downloaded \(.*[Cc]onnect/);
  const unavailable: UiSource = { releases: () => "http://x", exec: () => "503" };
  assert.deepEqual(ensureUiBuild({ folder, name: "v0.5.0", source: unavailable }), {
    state: "failed", reason: "UI build download failed: http://x/v0.5.0/atomaut-ui-v0.5.0.tar.gz.sha256 could not be downloaded (HTTP 503)",
  });
});

test("a tarball with no index.html is refused even when its checksum is right", async () => {
  const { root, server, folder } = await setUp("v0.5.0");
  const stray = join(root, "stray");
  mkdirSync(stray);
  writeFileSync(join(stray, "readme.txt"), "not a build\n");
  publishMemoryUiAsset(server.root, "v0.5.0", stray);
  assert.deepEqual(ensureUiBuild({ folder, name: "v0.5.0", source: from(server) }), { state: "failed", reason: "UI build unpack failed: the tarball holds no index.html, so it is not a build of the board UI" });
  assert.equal(existsSync(join(folder, "ui-build")), false);
});

test("a repository that is not on GitHub, with no override, fails and names ATOMAUT_RELEASES_URL", () => {
  const root = temporaryDirectory("ui-asset-");
  const folder = versionFolder(root, "v0.5.0", { shipsUiBuild: true });
  const step = ensureUiBuild({ folder, name: "v0.5.0", source: { releases: () => null, exec: () => { throw new Error("no request is made"); } } });
  assert.equal(step.state, "failed");
  assert.match(step.state === "failed" ? step.reason : "", /^UI build download failed: .*ATOMAUT_RELEASES_URL/);
});

test("the main channel's folder has no Release: it asks for nothing and says so", async () => {
  const { server, folder } = await setUp("main-1a2b3c4d");
  const step = ensureUiBuild({ folder, name: "main-1a2b3c4d", source: from(server) });
  assert.equal(step.state, "ok");
  assert.match(step.state === "ok" ? step.said ?? "" : "", /^main-1a2b3c4d is not a release, so it has no UI build to fetch/);
  assert.deepEqual(server.requests(), []);
});

test("A11-266: the build unpacks through a tar that behaves like macOS's bsdtar, which takes the short options only", async () => {
  const { root, server, folder } = await setUp("v0.5.0");
  publishMemoryUiAsset(server.root, "v0.5.0", distributionOf(root));
  const calls: string[][] = [];
  const step = ensureUiBuild({ folder, name: "v0.5.0", source: { releases: () => server.url, exec: bsdtarLikeExec(calls, memoryExec) } });
  assert.deepEqual(step, { state: "ok", said: "✓ UI build for v0.5.0 installed (2 files)" });
  assert.equal(readFileSync(join(folder, "ui-build", "_astro", "app.abc123.js"), "utf8"), "console.log(\"five\");\n");
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0]?.filter((argument) => argument.startsWith("--")), [], "no GNU long option is passed to tar");
});

test("A11-266: the stand-in refuses what bsdtar refuses, so the test above holds the unpack to bsdtar's options", () => {
  const exec = bsdtarLikeExec();
  assert.throws(() => exec("tar", ["--strip-components=1", "-xzf", "a.tar.gz"], {}), /Option --strip-components=1 is not supported/);
  assert.throws(() => exec("tar", ["-xzf", "a.tar.gz", "-C", "/", "-S"], {}), /Unrecognized option -S/);
});

test("A11-266: a tar that fails is a failed unpack that carries its own words, and nothing is left in the folder", async () => {
  const { root, server, folder } = await setUp("v0.5.0");
  publishMemoryUiAsset(server.root, "v0.5.0", distributionOf(root));
  const step = ensureUiBuild({ folder, name: "v0.5.0", source: { releases: () => server.url, exec: refusing } });
  assert.deepEqual(step, { state: "failed", reason: "UI build unpack failed: tar could not unpack it (tar: Error exit delayed from previous errors.)" });
  assert.deepEqual(readdirSync(folder), ["package.json"], "no ui-build and no ui-build.partial");
  assert.deepEqual(readdirSync(join(root, "versions")), ["v0.5.0"], "no staging folder");
});

test("A11-266: a build that cannot be moved into place is a failed rename that names the place", { skip: process.getuid?.() === 0 && "root is not refused by a read-only folder" }, async () => {
  const { root, server, folder } = await setUp("v0.5.0");
  publishMemoryUiAsset(server.root, "v0.5.0", distributionOf(root));
  const sealing: UiSource["exec"] = (file, commandArguments) => {
    if (file === "curl") return memoryExec(file, commandArguments);
    const done = memoryExec(file, commandArguments);
    chmodSync(folder, 0o555);
    return done;
  };
  assertRenameRefused(folder, { releases: () => server.url, exec: sealing });
});

function assertRenameRefused(folder: string, source: UiSource): void {
  try {
    assertFailedRename(ensureUiBuild({ folder, name: "v0.5.0", source }), folder);
  } finally {
    chmodSync(folder, 0o755);
  }
}

function assertFailedRename(step: ReturnType<typeof ensureUiBuild>, folder: string): void {
  const target = join(folder, "ui-build");
  assert.equal(step.state, "failed");
  assert.match(step.state === "failed" ? step.reason : "", new RegExp(String.raw`^UI build rename failed: it could not be moved into ${RegExp.escape(target)} \(EACCES`));
  assert.equal(existsSync(join(folder, "ui-build")), false);
}

test("A11-266: current does not move to a release that declares a UI build and has none", () => {
  const root = temporaryDirectory("ui-asset-");
  const tool = join(root, "tool");
  for (const [name, ships] of [["v0.4.0", false], ["v0.5.0", true]] as const) {
    const folder = versionFolder(tool, name, { shipsUiBuild: ships });
    addEmptyBin(folder);
  }
  symlinkSync(join("versions", "v0.4.0"), join(tool, "current"), "dir");
  assert.throws(() => swapCurrent(tool, "v0.5.0"), /^Error: versions\/v0\.5\.0 declares a UI build and has none, so current stays where it is$/);
  assert.equal(readlinkSync(join(tool, "current")), join("versions", "v0.4.0"), "the link is where it was");
  mkdirSync(join(tool, "versions", "v0.5.0", "ui-build"));
  writeFileSync(join(tool, "versions", "v0.5.0", "ui-build", "index.html"), "built\n");
  swapCurrent(tool, "v0.5.0");
  assert.equal(readlinkSync(join(tool, "current")), join("versions", "v0.5.0"));
});

test("A11-266: the main channel's folder, which has no Release to fetch from, may become current without a build", () => {
  const root = temporaryDirectory("ui-asset-");
  const tool = join(root, "tool");
  const folder = versionFolder(tool, "main-1a2b3c4d", { shipsUiBuild: true });
  mkdirSync(join(folder, "src"), { recursive: true });
  writeFileSync(join(folder, "src", "bin.ts"), "");
  swapCurrent(tool, "main-1a2b3c4d");
  assert.equal(readlinkSync(join(tool, "current")), join("versions", "main-1a2b3c4d"));
});

test("A11-266: a failure that is none of the download, the checksum, the unpack or the rename is a failed stage, not a failed download", async () => {
  const { server, folder } = await setUp("v0.5.0");
  const step = ensureUiBuild({ folder, name: "v0.5.0", source: { releases: () => server.url, exec: writesNothing } });
  assert.equal(step.state, "failed");
  assert.match(step.state === "failed" ? step.reason : "", /^UI build stage failed: ENOENT/);
  assert.deepEqual(readdirSync(folder), ["package.json"]);
});

function addEmptyBin(folder: string): void {
  mkdirSync(join(folder, "src"), { recursive: true });
  writeFileSync(join(folder, "src", "bin.ts"), "");
}
