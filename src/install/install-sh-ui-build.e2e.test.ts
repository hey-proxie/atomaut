// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- install.sh runs against a bare repository this file builds, in a temporary HOME; nothing reaches the network, `gh` or the real home
/**
 * `install.sh` FOR A RELEASE THAT SHIPS A UI BUILD: THE BUILD IS DOWNLOADED, CHECKED AND UNPACKED BEFORE `current` MOVES (A11-185 and the UI step).
 *
 * END TO END: every case runs the script itself. The limit is 50 programs for the file (src/test-host/test-spawn-limit.ts), so the repository and the UI build are made once.
 *
 * The release server is a local HTTP server in a scratch folder (./fixtures/release-server.ts), so no request leaves this machine.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { publishUiAsset, startReleaseServer } from "./fixtures/release-server.ts";
import type { UiAssetPaths } from "./fixtures/release-server.types.ts";
import { copiedRepository } from "../lib/test-runs/copied-repository-fixture.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { ESCAPE, IS_SCRIPT_UTIL_LINUX, TOOLS, currentOf, fixture, install, installOnTerminal, lastLine, launch, programPath, shown, stub, uiRelease } from "./install-sh-fixture.ts";

/** The one UI build every case publishes, packed once by the release's own script (`node`, then `tar`). */
const packedUi = copiedRepository("install-sh-ui-", (root) => {
  publishUiAsset(root, "v0.13.0", uiDistribution(root));
  return { root };
});

/**
 * Puts the packed UI build of v0.13.0 where the release server serves it, over whatever is there.
 * @param serverRoot the directory the server serves
 */
function publishBuild(serverRoot: string): UiAssetPaths {
  const out = join(serverRoot, "v0.13.0");
  cpSync(join(packedUi().root, "v0.13.0"), out, { recursive: true });
  return { tarball: join(out, "atomaut-ui-v0.13.0.tar.gz"), checksum: join(out, "atomaut-ui-v0.13.0.tar.gz.sha256") };
}

/**
 * A built UI whose page says `label`.
 * @param root the scratch folder the build is made in
 */
function uiDistribution(root: string): string {
  const label = "thirteen";
  const distribution = join(root, `dist-${label}`);
  mkdirSync(join(distribution, "_astro"), { recursive: true });
  writeFileSync(join(distribution, "index.html"), `<title>${label}</title>\n`);
  writeFileSync(join(distribution, "_astro", "app.js"), `console.log("${label}");\n`);
  return distribution;
}

/** `withGithub()` with v0.2.0 installed and current, and the UI-declaring release v0.13.0 cut after it. */
async function withEarlierInstall() {
  const github = await withGithub();
  assert.equal(install({ home: github.home, path: github.path, repo: github.repo, args: ["--version", "v0.2.0"], extra: github.env }).status, 0);
  uiRelease(github.repo);
  return github;
}

/** The fixture with the stub GitHub running, and curl on the PATH. */
async function withGithub() {
  const scratch = fixture();
  const server = await startReleaseServer(join(scratch.root, "github"));
  return { ...scratch, server, env: { ATOMAUT_RELEASES_URL: server.url } };
}

const versionsOf = (home: string) => readdirSync(join(home, ".atomaut", "tool", "versions")).toSorted(compareCodeUnits);
const LAUNCHER_AT = "~/.local/bin/atomaut";

test("a release that ships a UI build has it downloaded, checked and unpacked into its folder before current moves, and the report has the step", async () => {
  const { home, repo, path, server, env } = await withEarlierInstall();
  publishBuild(server.root);
  const result = install({ home, path: `${join(home, ".local", "bin")}:${path}`, repo, args: [], extra: env });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(result.stdout, [
    "Installing atomaut",
    "",
    "  ok Downloaded atomaut v0.13.0",
    "  ok Downloaded its UI build",
    `  ok Added the atomaut command  (${LAUNCHER_AT})`,
    "",
    `atomaut install OK: v0.13.0 installed, command at ${LAUNCHER_AT}`,
    "",
    "Next:",
    "  atomaut onboard       set up this machine",
    "  atomaut doctor        check everything works",
    "",
  ].join("\n"));
  const folder = join(home, ".atomaut", "tool", "versions", "v0.13.0");
  assert.equal(readFileSync(join(folder, "ui-build", "index.html"), "utf8"), "<title>thirteen</title>\n");
  assert.equal(readFileSync(join(folder, "ui-build", "_astro", "app.js"), "utf8"), "console.log(\"thirteen\");\n");
  assert.equal(currentOf(home), join("versions", "v0.13.0"));
  assert.deepEqual(versionsOf(home), ["v0.13.0", "v0.2.0"], "no .partial and no staging folder is left");
  assert.deepEqual(readdirSync(folder).toSorted(compareCodeUnits), ["package.json", "src", "ui-build"]);
  assert.deepEqual(server.requests(), ["/v0.13.0/atomaut-ui-v0.13.0.tar.gz.sha256", "/v0.13.0/atomaut-ui-v0.13.0.tar.gz"]);
});

test("--verbose adds the asset's address and the verified checksum under the UI step", async () => {
  const { home, repo, path, server, env } = await withGithub();
  uiRelease(repo);
  const { checksum } = publishBuild(server.root);
  const digest = readFileSync(checksum, "utf8").split(" ", 1)[0];
  const result = install({ home, path, repo, args: ["--version", "v0.13.0", "--verbose"], extra: env });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, new RegExp(String.raw`^ {2}ok Downloaded its UI build\n {6}downloading ${server.url}/v0\.13\.0/atomaut-ui-v0\.13\.0\.tar\.gz\.sha256\n {6}downloading .*\.tar\.gz\n {6}checksum ${digest} verified$`, "m"));
});

test("a release before the marker installs exactly as it did: no UI step, and not one request reaches GitHub", async () => {
  const { home, repo, path, server, env } = await withGithub();
  const result = install({ home, path, repo, args: [], extra: env });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.doesNotMatch(result.stdout, /UI build/);
  assert.deepEqual(server.requests(), []);
  assert.equal(existsSync(join(home, ".atomaut", "tool", "versions", "v0.10.0", "ui-build")), false);
});

test("a release whose UI build is not attached yet fails with the FAILED line, says to try again in a few minutes, and leaves current where it was", async () => {
  const { home, repo, path, env } = await withEarlierInstall();
  const result = install({ home, path, repo, args: [], extra: env });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /^ {2}FAILED Download its UI build$/m);
  assert.equal(lastLine(result.stdout), "atomaut install FAILED: v0.13.0 has not attached its UI build yet (CI attaches it a few minutes after the release), so current stays where it was. Run this again in a few minutes. Its download was kept in ~/.atomaut/tool, so the next run is faster. Your earlier install, v0.2.0, still works.");
  assert.equal(currentOf(home), join("versions", "v0.2.0"));
  assert.match(launch(home, path), /^fixture v0\.2\.0 /);
  assert.deepEqual(versionsOf(home), ["v0.2.0"], "no folder for v0.13.0, finished or half");
});

test("a checksum that does not match fails the install, names it, and leaves current where it was", async () => {
  const { home, repo, path, server, env } = await withEarlierInstall();
  const { checksum } = publishBuild(server.root);
  writeFileSync(checksum, `${"0".repeat(64)}  atomaut-ui-v0.13.0.tar.gz\n`);
  const result = install({ home, path, repo, args: [], extra: env });
  assert.equal(result.status, 1);
  assert.equal(lastLine(result.stdout), "atomaut install FAILED: the UI build of v0.13.0 did not match its checksum, so current stays where it was. Run this again in a few minutes. Its download was kept in ~/.atomaut/tool, so the next run is faster. Your earlier install, v0.2.0, still works.");
  assert.equal(currentOf(home), join("versions", "v0.2.0"));
  assert.deepEqual(versionsOf(home), ["v0.2.0"]);
  publishBuild(server.root);
  const again = install({ home, path, repo, args: [], extra: env });
  assert.equal(again.status, 0, again.stdout + again.stderr);
  assert.equal(currentOf(home), join("versions", "v0.13.0"), "once the checksum is right, the same install goes through");
});

test("a tarball changed after its checksum was made fails the install", async () => {
  const { home, repo, path, server, env } = await withGithub();
  uiRelease(repo);
  const { tarball } = publishBuild(server.root);
  writeFileSync(tarball, Buffer.concat([readFileSync(tarball), Buffer.from("tampered")]));
  const result = install({ home, path, repo, args: ["--version", "v0.13.0"], extra: env });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /the UI build of v0\.13\.0 did not match its checksum/);
  assert.equal(existsSync(join(home, ".atomaut", "tool", "current")), false, "nothing was ever current");
  assert.deepEqual(versionsOf(home), []);
});

test("a download that cannot reach the server fails the install naming curl's words, and a repository that is not on GitHub, with no override, names ATOMAUT_RELEASES_URL", async () => {
  const { home, repo, path } = fixture();
  uiRelease(repo);
  const unreachable = install({ home, path, repo, args: ["--version", "v0.13.0"], extra: { ATOMAUT_RELEASES_URL: "http://127.0.0.1:1/dl" } });
  assert.equal(unreachable.status, 1);
  assert.match(unreachable.stdout, /^ {2}the UI build of v0\.13\.0 could not be downloaded from http:\/\/127\.0\.0\.1:1\/dl\/v0\.13\.0\/atomaut-ui-v0\.13\.0\.tar\.gz\.sha256 \(.*\), so current stays where it was\./m);
  const elsewhere = install({ home, path, repo, args: ["--version", "v0.13.0"] });
  assert.equal(elsewhere.status, 1);
  assert.match(elsewhere.stdout, /the UI build of v0\.13\.0 cannot be fetched: .* is not a GitHub URL, so current stays where it was\. Set ATOMAUT_RELEASES_URL to where its releases are downloaded from, then run this again/);
  assert.deepEqual(versionsOf(home), []);
});

test("a folder that was built already, and is not current, is given its build, and a failure there stops the move", async () => {
  const { home, repo, path, server, env } = await withEarlierInstall();
  const folder = join(home, ".atomaut", "tool", "versions", "v0.13.0");
  mkdirSync(join(folder, "src"), { recursive: true });
  writeFileSync(join(folder, "src", "bin.ts"), "console.log(\"fixture v0.13.0\");\n");
  writeFileSync(join(folder, "package.json"), JSON.stringify({ atomaut: { shipsUiBuild: true } }));
  const refused = install({ home, path, repo, args: ["--version", "v0.13.0"], extra: env });
  assert.equal(refused.status, 1);
  assert.match(refused.stdout, /v0\.13\.0 has not attached its UI build yet/);
  assert.equal(currentOf(home), join("versions", "v0.2.0"));
  assert.equal(existsSync(join(folder, "ui-build")), false);
  publishBuild(server.root);
  const completed = install({ home, path, repo, args: ["--version", "v0.13.0"], extra: env });
  assert.equal(completed.status, 0, completed.stdout + completed.stderr);
  assert.equal(readFileSync(join(folder, "ui-build", "index.html"), "utf8"), "<title>thirteen</title>\n");
  assert.equal(currentOf(home), join("versions", "v0.13.0"));
});

test("running it again on the release that is current completes a missing build, and when it cannot says so under the steps and still succeeds", async () => {
  const { home, repo, path, server, env } = await withGithub();
  uiRelease(repo);
  publishBuild(server.root);
  assert.equal(install({ home, path, repo, args: ["--version", "v0.13.0"], extra: env }).status, 0);
  const folder = join(home, ".atomaut", "tool", "versions", "v0.13.0");
  rmSync(join(folder, "ui-build"), { recursive: true });
  const completed = install({ home, path, repo, args: ["--version", "v0.13.0"], extra: env });
  assert.equal(completed.status, 0, completed.stdout + completed.stderr);
  assert.equal(existsSync(join(folder, "ui-build", "index.html")), true);
  const asked = server.requests().length;
  const quiet = install({ home, path, repo, args: ["--version", "v0.13.0"], extra: env });
  assert.doesNotMatch(quiet.stdout, /UI build/);
  assert.equal(server.requests().length, asked, "a folder that has its build asks for nothing");
  rmSync(join(folder, "ui-build"), { recursive: true });
  rmSync(join(server.root, "v0.13.0"), { recursive: true });
  const warned = install({ home, path, repo, args: ["--version", "v0.13.0"], extra: env });
  assert.equal(warned.status, 0, "stopping would change nothing: it is current already");
  assert.match(warned.stdout, /^atomaut v0\.13\.0 is current, but its UI build could not be fetched: v0\.13\.0 has not attached its UI build yet .*\. \/ shows the missing-build page until atomaut update fetches it\.$/m);
  assert.equal(existsSync(join(folder, "ui-build")), false);
});

test("curl is checked in preflight with the other tools, before anything is written, with the command that fixes it", () => {
  const { root, home, repo } = fixture();
  const withoutCurl = join(root, "tools-without-curl");
  mkdirSync(withoutCurl);
  const withoutCurlTools = TOOLS.filter((tool) => tool !== "curl");
  for (const name of withoutCurlTools) symlinkSync(programPath(name), join(withoutCurl, name));
  symlinkSync(process.execPath, join(withoutCurl, "node"));
  const result = install({ home, path: `${stub({ root, folder: "default-npm", name: "npm" })}:${withoutCurl}`, repo });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /^ {2}curl is not installed, and a release's UI build is downloaded with it\./m);
  assert.match(result.stdout, /^ {2}FAILED Check what atomaut needs$/m);
  assert.equal(existsSync(join(home, ".atomaut")), false, "preflight ran before the first mkdir");
});

test("on a terminal the UI step has the mark and the colour of the others", { skip: !IS_SCRIPT_UTIL_LINUX && "util-linux `script` gives a pseudo-terminal; this machine's `script` is not that one" }, async () => {
  const { home, repo, path, server, env } = await withGithub();
  uiRelease(repo);
  publishBuild(server.root);
  const result = installOnTerminal({ home, path: `${join(home, ".local", "bin")}:${path}`, repo, extra: env });
  assert.equal(result.status, 0, result.stdout);
  assert.equal(shown(result.stdout), ["Installing atomaut", "", "  ✓ Downloaded atomaut v0.13.0", "  ✓ Downloaded its UI build", `  ✓ Added the atomaut command  (${LAUNCHER_AT})`, "", "atomaut v0.13.0 is installed.", "", "Next:",
    "  atomaut onboard       set up this machine", "  atomaut doctor        check everything works", ""].join("\n"));
  assert.equal(result.stdout.includes(`${ESCAPE}32m`), true);
});

test("a build that unpacks but cannot be moved into place fails the install and leaves current where it was, where the move is not a step set -e would catch", async () => {
  const { root, home, repo, path, server, env } = await withEarlierInstall();
  publishBuild(server.root);
  const failing = join(root, "failing-mv");
  mkdirSync(failing);
  writeFileSync(join(failing, "mv"), `#!/bin/sh\ncase "$2" in */ui-build) exit 1 ;; esac\nexec ${programPath("mv")} "$@"\n`, { mode: 0o755 });
  const result = install({ home, path: `${failing}:${path}`, repo, args: [], extra: env });
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stdout, /the UI build of v0\.13\.0 could not be moved into .*\/ui-build, so current stays where it was/);
  assert.equal(currentOf(home), join("versions", "v0.2.0"));
  assert.deepEqual(versionsOf(home), ["v0.2.0"]);
});
