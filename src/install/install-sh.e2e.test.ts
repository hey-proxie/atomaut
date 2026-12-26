// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- install.sh runs against a bare repository this file builds, in a temporary HOME; nothing reaches the network, `gh` or the real home
/**
 * `install.sh` IN A TEMPORARY HOME, FROM A LOCAL BARE REPOSITORY WITH FAKE RELEASE TAGS.
 *
 * The tags are v0.2.0, v0.9.0, v0.10.0 and v0.11.0-rc1, so the newest release is v0.10.0 only when the order is numeric (a text sort says v0.9.0)
 * and a pre-release is not a release. Each tag's `src/bin.ts` prints its own tag, so the launcher's output says which release it runs.
 *
 * END TO END: every case runs the script itself. The limit is 50 programs for the file (src/test-host/test-spawn-limit.ts), so the fixture builds its repository once and each case gets a copy.
 *
 * THE PATH IS BUILT, NOT INHERITED (A11-185). Whether npm or corepack is found is the point of several cases, so the PATH holds node, the programs
 * install.sh itself runs, and whatever stubs a case adds: never `/usr/bin`, which can hold an npm of its own.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PINNED_PNPM, INSTALL_FLAGS, ESCAPE, IS_SCRIPT_UTIL_LINUX, currentOf, dependencyRelease, fixture, install, installOnTerminal, lastLine, launch, oldNodeDirectory, shown, stub, toolsDirectory } from "./install-sh-fixture.ts";

const compareCodeUnits = (a: string, b: string): number => (a < b ? -1 : (a > b ? 1 : 0));

test("install.sh installs the newest release by numeric order into its own folder, points current at it, and the launcher runs through current", () => {
  const { home, repo, path } = fixture();
  const result = install({ home, path, repo });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(launch(home, path, ["doctor"]), `fixture v0.10.0 ${join(home, ".atomaut")} doctor`);
  const tool = join(home, ".atomaut", "tool");
  assert.equal(currentOf(home), join("versions", "v0.10.0"));
  assert.equal(lstatSync(join(tool, "current")).isSymbolicLink(), true);
  assert.deepEqual(readdirSync(join(tool, "versions")), ["v0.10.0"], "one folder, built whole: no .partial is left");
  assert.equal(existsSync(join(tool, "repo.git", "HEAD")), true, "the bare mirror update fetches into");
  assert.equal(statSync(join(home, ".local", "bin", "atomaut")).mode & 0o777, 0o755);
  assert.equal(statSync(join(home, ".atomaut")).mode & 0o777, 0o700);
  assert.match(readFileSync(join(home, ".local", "bin", "atomaut"), "utf8"), new RegExp(`exec node '${join(tool, "current", "src", "bin.ts").replaceAll('.', String.raw`\.`)}'`));
  assert.match(result.stdout, /is not on your PATH/);
  assert.match(result.stdout, new RegExp(String.raw`export PATH="${join(home, ".local", "bin")}:\$PATH"`));
});

test("install.sh --version installs that release, and running it again builds the newest beside it and moves current", () => {
  const { home, repo, path } = fixture();
  assert.equal(install({ home, path, repo, args: ["--version", "v0.2.0"] }).status, 0);
  assert.equal(launch(home, path), `fixture v0.2.0 ${join(home, ".atomaut")}`);
  const again = install({ home, path, repo, args: ["--verbose"] });
  assert.equal(again.status, 0, again.stdout + again.stderr);
  assert.match(again.stdout, /updated ~\/\.atomaut\/tool\/repo\.git/);
  assert.equal(launch(home, path), `fixture v0.10.0 ${join(home, ".atomaut")}`);
  assert.deepEqual(readdirSync(join(home, ".atomaut", "tool", "versions")).toSorted(compareCodeUnits), ["v0.10.0", "v0.2.0"], "the older folder stays: a run that started on it keeps calling it, and update prunes it");
  const third = install({ home, path, repo, args: ["--verbose"] });
  assert.match(third.stdout, /v0\.10\.0 was built already/);
});

test("install.sh refuses a --version that is not a release, and one the repository lacks, and ends each with the FAILED line", () => {
  const { home, repo, path } = fixture();
  const rc = install({ home, path, repo, args: ["--version", "v0.11.0-rc1"] });
  assert.equal(rc.status, 1);
  assert.match(rc.stdout, /not a release tag/);
  assert.equal(lastLine(rc.stdout).startsWith("atomaut install FAILED: "), true, rc.stdout);
  const absent = install({ home, path, repo, args: ["--version", "v9.9.9"] });
  assert.equal(absent.status, 1);
  assert.match(absent.stdout, /there is no release v9\.9\.9/);
  assert.equal(lastLine(absent.stdout), "atomaut install FAILED: there is no release v9.9.9. Its download was kept in ~/.atomaut/tool, so the next run is faster. Nothing is installed yet.");
  assert.equal(existsSync(join(home, ".local", "bin", "atomaut")), false);
});

test("install.sh honours ATOMAUT_HOME, and the launcher exports it and the host file beside it", () => {
  const { root, home, repo, path } = fixture();
  const custom = join(root, "custom-home");
  assert.equal(install({ home, path, repo, args: [], extra: { ATOMAUT_HOME: custom } }).status, 0);
  assert.ok(existsSync(join(custom, "tool", "versions", "v0.10.0", "src", "bin.ts")));
  assert.equal(launch(home, path), `fixture v0.10.0 ${custom}`);
  const launcher = readFileSync(join(home, ".local", "bin", "atomaut"), "utf8");
  assert.match(launcher, new RegExp(String.raw`ATOMAUT_HOST="\$ATOMAUT_HOME/host.json"`));
});

test("install.sh says nothing about PATH when the launcher's directory is on it", () => {
  const { home, repo, path } = fixture();
  const result = install({ home, path: `${join(home, ".local", "bin")}:${path}`, repo });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.doesNotMatch(result.stdout, /not on your PATH/);
});

test("install.sh refuses without Node, and with a Node older than 24, ends with the FAILED line, and installs nothing", () => {
  const { root, home, repo } = fixture();
  const none = install({ home, path: toolsDirectory(root), repo });
  assert.equal(none.status, 1);
  assert.match(none.stdout, /no `node` on PATH/);
  assert.match(none.stdout, /https:\/\/nodejs\.org\/en\/download/);
  assert.equal(lastLine(none.stdout).startsWith("atomaut install FAILED: "), true, none.stdout);
  const tooOld = install({ home, path: `${oldNodeDirectory(root)}:${toolsDirectory(root)}`, repo });
  assert.equal(tooOld.status, 1);
  assert.match(tooOld.stdout, /node is v22\.11\.0/);
  assert.equal(existsSync(join(home, ".atomaut")), false);
});

test("install.sh leaves an earlier install's checkout alone, and says atomaut update moves its services onto this install", () => {
  const { home, repo, path } = fixture();
  const checkout = join(home, ".atomaut", "agent-org");
  mkdirSync(join(checkout, ".git"), { recursive: true });
  writeFileSync(join(checkout, "marker"), "an earlier checkout\n");
  const result = install({ home, path, repo });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(readFileSync(join(checkout, "marker"), "utf8"), "an earlier checkout\n");
  assert.match(result.stdout, /An earlier install's checkout at ~\/\.atomaut\/agent-org is left as it is\. atomaut update moves its services onto this install\./);
});

test("install.sh installs a release's dependencies with the pinned pnpm through the corepack beside node, not the pnpm on PATH, and leaves current where it was when that install fails", () => {
  const { root, home, repo, path } = fixture();
  assert.equal(install({ home, path, repo }).status, 0);
  dependencyRelease(repo);
  const failing = join(stub({ root, folder: "failing-pnpm", name: "corepack", fails: true }), "corepack");
  const failed = install({ home, path, repo, args: [], extra: { ATOMAUT_COREPACK: failing } });
  assert.equal(failed.status, 1);
  assert.match(failed.stdout, /installing the dependencies failed/);
  assert.match(failed.stdout, /^ {2}FAILED Install its dependencies$/m);
  assert.equal(lastLine(failed.stdout), "atomaut install FAILED: installing the dependencies failed, so current stays where it was. Fix what pnpm printed above, then run this again. Its download was kept in ~/.atomaut/tool, so the next run is faster. Your earlier install, v0.10.0, still works.");
  assert.match(launch(home, path), /^fixture v0\.10\.0 /);
  assert.deepEqual(readdirSync(join(home, ".atomaut", "tool", "versions")), ["v0.10.0"], "no half folder is left for the failed release");
  const passing = join(stub({ root, folder: "passing-pnpm", name: "corepack" }), "corepack");
  const passed = install({ home, path, repo, args: [], extra: { ATOMAUT_COREPACK: passing } });
  assert.equal(passed.status, 0, passed.stdout + passed.stderr);
  assert.equal(readFileSync(join(root, "corepack-args"), "utf8").trim(), `${PINNED_PNPM} ${INSTALL_FLAGS}`);
  assert.match(passed.stdout, /^ {2}ok Installed its dependencies$/m, "the usual runner is not named: the line stays as short as the ticket's example");
  assert.equal(launch(home, path), "fixture v0.12.0");
  assert.equal(currentOf(home), join("versions", "v0.12.0"));
});

test("with no corepack beside node or on PATH, the dependencies install through `npm exec` at the pinned version, and the line says so", () => {
  const { root, home, repo, bare } = fixture();
  dependencyRelease(repo);
  const npm = stub({ root, folder: "npm-bin", name: "npm" });
  const result = install({ home, path: `${npm}:${bare}`, repo });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(readFileSync(join(root, "npm-args"), "utf8").trim(), `exec --yes ${PINNED_PNPM} -- ${INSTALL_FLAGS}`);
  assert.match(result.stdout, /^ {2}ok Installed its dependencies {2}\(pnpm 10\.34\.5 through npm exec\)$/m);
  assert.equal(launch(home, bare), "fixture v0.12.0");
});

test("a corepack on PATH, with none beside node, runs the pinned pnpm before npm exec does, and the line says so", () => {
  const { root, home, repo, bare } = fixture();
  dependencyRelease(repo);
  const npm = stub({ root, folder: "npm-bin", name: "npm" });
  const corepack = stub({ root, folder: "corepack-bin", name: "corepack" });
  const result = install({ home, path: `${corepack}:${npm}:${bare}`, repo });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(readFileSync(join(root, "corepack-args"), "utf8").trim(), `${PINNED_PNPM} ${INSTALL_FLAGS}`);
  assert.equal(existsSync(join(root, "npm-args")), false, "npm exec was not needed");
  assert.match(result.stdout, /^ {2}ok Installed its dependencies {2}\(pnpm 10\.34\.5 through corepack on PATH\)$/m);
});

test("with neither corepack nor npm, install.sh fails in preflight with both commands, ends with the FAILED line, and writes nothing", () => {
  const { home, repo, bare } = fixture();
  const result = install({ home, path: bare, repo });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /^ {2}pnpm 10\.34\.5 cannot run: there is no corepack beside node or on PATH, and no npm to run `npm exec` with\. To fix it, run one of:$/m);
  for (const fix of ["brew install corepack", "npm install -g corepack"]) assert.ok(result.stdout.includes(`\n    ${fix}\n`), `${fix} on its own indented line`);
  assert.equal(lastLine(result.stdout), "atomaut install FAILED: pnpm 10.34.5 cannot run: there is no corepack beside node or on PATH, and no npm to run `npm exec` with. Nothing was changed.");
  assert.equal(existsSync(join(home, ".atomaut")), false, "no clone, no folder");
  assert.equal(existsSync(join(home, ".local")), false);
  assert.equal(result.stdout.includes(ESCAPE), false, "no colour when stdout is not a terminal");
});

test("an ATOMAUT_COREPACK that is not an executable file is refused by name in preflight, not replaced by a download through npm", () => {
  const { home, repo, path } = fixture();
  const result = install({ home, path, repo, args: [], extra: { ATOMAUT_COREPACK: "/nonexistent/corepack" } });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /ATOMAUT_COREPACK names \/nonexistent\/corepack, which is not an executable file/);
  assert.equal(lastLine(result.stdout), "atomaut install FAILED: ATOMAUT_COREPACK names /nonexistent/corepack, which is not an executable file. Nothing was changed.");
  assert.equal(existsSync(join(home, ".atomaut")), false);
});

test("a Node older than 24 fails in preflight, before any clone, and lists the Node problem and the missing runner together", () => {
  const { root, home, repo } = fixture();
  const result = install({ home, path: `${oldNodeDirectory(root)}:${toolsDirectory(root)}`, repo });
  assert.equal(result.status, 1);
  for (const line of [/^ {2}Node\.js 24 or newer is needed, and node is v22\.11\.0\./m, /^ {2}pnpm 10\.34\.5 cannot run/m, /^ {2}FAILED Check what atomaut needs$/m]) assert.match(result.stdout, line);
  assert.equal(lastLine(result.stdout), "atomaut install FAILED: 2 things atomaut needs are missing (listed above). Nothing was changed.");
  assert.equal(existsSync(join(home, ".atomaut")), false, "preflight ran before the first mkdir, so no clone ran");
  assert.equal(existsSync(join(root, "atomaut.git")), true);
});

test("the Node fix is the command for how node was installed: Homebrew, nvm, fnm, or a plain download", () => {
  const { root, home, repo } = fixture();
  const path = `${oldNodeDirectory(root)}:${toolsDirectory(root)}`;
  const fixes = (onPath: string, extra: Record<string, string> = {}) => install({ home, path: onPath, repo, args: [], extra }).stdout;
  assert.match(fixes(path, { NVM_DIR: "/x/.nvm" }), /^ {4}nvm install 24 && nvm use 24$/m);
  assert.match(fixes(path, { FNM_DIR: "/x/fnm" }), /^ {4}fnm install 24 && fnm use 24$/m);
  assert.match(fixes(path), /Download Node\.js 24 or newer from https:\/\/nodejs\.org\/en\/download, or with a version manager, run:/);
  const prefix = join(root, "homebrew");
  mkdirSync(join(prefix, "bin"), { recursive: true });
  writeFileSync(join(prefix, "bin", "node"), "#!/bin/sh\necho v22.11.0\n", { mode: 0o755 });
  writeFileSync(join(prefix, "bin", "brew"), `#!/bin/sh\n[ "$1" = "--prefix" ] && echo "${prefix}"\nexit 0\n`, { mode: 0o755 });
  const brewed = fixes(`${join(prefix, "bin")}:${toolsDirectory(root)}`);
  assert.match(brewed, /^ {4}brew upgrade node$/m);
  assert.match(brewed, /^ {4}brew install corepack$/m);
  assert.ok(brewed.indexOf("brew install corepack") < brewed.indexOf("npm install -g corepack"), "on Homebrew the brew command is first");
  const brewOnly = join(root, "brew-only");
  mkdirSync(brewOnly);
  symlinkSync(join(prefix, "bin", "brew"), join(brewOnly, "brew"));
  assert.match(fixes(`${oldNodeDirectory(root)}:${brewOnly}:${toolsDirectory(root)}`), /or run:\n {4}brew install node$/m, "a node that is not brew's, with brew on PATH, offers the download first and then brew");
});

test("a success ends with the OK line, and its whole report is the plain form: no colour, no marks, no repeated prefix", () => {
  const { root, home, repo, path } = fixture();
  dependencyRelease(repo);
  const corepack = join(stub({ root, folder: "pnpm-bin", name: "corepack" }), "corepack");
  const result = install({ home, path: `${join(home, ".local", "bin")}:${path}`, repo, args: [], extra: { ATOMAUT_COREPACK: corepack } });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(result.stdout, [
    "Installing atomaut",
    "",
    "  ok Downloaded atomaut v0.12.0",
    "  ok Installed its dependencies",
    "  ok Added the atomaut command  (~/.local/bin/atomaut)",
    "",
    "atomaut install OK: v0.12.0 installed, command at ~/.local/bin/atomaut",
    "",
    "Next:",
    "  atomaut onboard       set up this machine",
    "  atomaut doctor        check everything works",
    "",
  ].join("\n"));
  assert.equal(result.stdout.includes(ESCAPE) || result.stdout.includes("✓"), false);
});

test("on a terminal the report is the ticket's example, in colour, and NO_COLOR keeps the marks and drops the colour", { skip: !IS_SCRIPT_UTIL_LINUX && "util-linux `script` gives a pseudo-terminal; this machine's `script` is not that one" }, () => {
  const { root, home, repo, path } = fixture();
  dependencyRelease(repo);
  const corepack = join(stub({ root, folder: "pnpm-bin", name: "corepack" }), "corepack");
  const withBin = `${join(home, ".local", "bin")}:${path}`;
  const expected = [
    "Installing atomaut",
    "",
    "  ✓ Downloaded atomaut v0.12.0",
    "  ✓ Installed its dependencies",
    "  ✓ Added the atomaut command  (~/.local/bin/atomaut)",
    "",
    "atomaut v0.12.0 is installed.",
    "",
    "Next:",
    "  atomaut onboard       set up this machine",
    "  atomaut doctor        check everything works",
    "",
  ].join("\n");
  const coloured = installOnTerminal({ home, path: withBin, repo, extra: { ATOMAUT_COREPACK: corepack } });
  assert.equal(coloured.status, 0, coloured.stdout);
  assert.equal(shown(coloured.stdout), expected);
  assert.equal(coloured.stdout.includes(`${ESCAPE}32m`), true, "green marks and outcome");
  rmSync(join(home, ".atomaut"), { recursive: true, force: true });
  const plainColour = installOnTerminal({ home, path: withBin, repo, extra: { ATOMAUT_COREPACK: corepack, NO_COLOR: "1" } });
  assert.equal(plainColour.status, 0, plainColour.stdout);
  assert.equal(plainColour.stdout.includes(ESCAPE), false, "NO_COLOR removes every colour code");
  assert.equal(plainColour.stdout.replaceAll("\r", ""), expected);
});

test("on a terminal a failure marks the failed step, says atomaut was not installed, then the reasons and the fix commands, indented", { skip: !IS_SCRIPT_UTIL_LINUX && "util-linux `script` gives a pseudo-terminal; this machine's `script` is not that one" }, () => {
  const { root, home, repo } = fixture();
  const result = installOnTerminal({ home, path: `${oldNodeDirectory(root)}:${toolsDirectory(root)}`, repo });
  assert.equal(result.status, 1);
  const text = shown(result.stdout);
  assert.equal(text.startsWith("Installing atomaut\n\n  ✗ Check what atomaut needs\n\natomaut was not installed.\n\n  Node.js 24 or newer is needed, and node is v22.11.0."), true, text);
  assert.match(text, /\n {2}pnpm 10\.34\.5 cannot run: .* To fix it, run one of:\n {4}npm install -g corepack\n {4}brew install corepack\n\n {2}Nothing was changed\.\n$/);
  assert.equal(text.includes("atomaut install FAILED"), false, "the plain form's last line is not on a terminal");
  assert.equal(result.stdout.includes(`${ESCAPE}31m`), true, "red mark and outcome");
});

test("a step that fails under set -e still ends with the FAILED line, and the failed step is marked", () => {
  const { root, home, path } = fixture();
  const result = install({ home, path, repo: join(root, "no-such-repository.git") });
  assert.equal(result.status, 128);
  assert.match(result.stdout, /^ {2}FAILED Download atomaut$/m);
  assert.equal(lastLine(result.stdout), "atomaut install FAILED: a step failed; the message above says why. Nothing is installed yet.");
  assert.equal(result.stdout.includes(ESCAPE), false);
});

test("the mirror, the versions folder and the current link appear only with --verbose, and paths are shortened with ~", () => {
  const { home, repo, path } = fixture();
  const quiet = install({ home, path: `${join(home, ".local", "bin")}:${path}`, repo });
  assert.equal(quiet.status, 0, quiet.stdout + quiet.stderr);
  for (const internal of ["repo.git", "versions/", "/current"]) assert.equal(quiet.stdout.includes(internal), false, `${internal} is an internal`);
  assert.equal(quiet.stdout.includes(home), false, "every path under the home is written with ~");
  rmSync(join(home, ".atomaut"), { recursive: true, force: true });
  const loud = install({ home, path: `${join(home, ".local", "bin")}:${path}`, repo, args: ["--verbose"] });
  assert.equal(loud.status, 0, loud.stdout + loud.stderr);
  const internals = [/cloned .* into ~\/\.atomaut\/tool\/repo\.git/, /built into ~\/\.atomaut\/tool\/versions\/v0\.10\.0/, /~\/\.atomaut\/tool\/current names versions\/v0\.10\.0/, /^ {2}ok Checked what atomaut needs$/m];
  for (const internal of internals) assert.match(loud.stdout, internal);
});

test("--help prints the usage and no report", () => {
  const { home, repo, path } = fixture();
  const result = install({ home, path, repo, args: ["--help"] });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /^Usage: install\.sh \[--version vX\.Y\.Z\] \[--verbose\]/);
  assert.doesNotMatch(result.stdout, /Installing atomaut|install OK|FAILED/);
});

test("A11-223: with no herdr on PATH install.sh still ends OK, and notes that onboard installs the pinned herdr", () => {
  const { home, repo, path } = fixture({ herdr: false });
  const result = install({ home, path, repo });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const notes = result.stdout.split("\n").filter((line) => line.includes("herdr"));
  assert.deepEqual(notes, ["herdr is not installed. atomaut onboard installs herdr 0.9.3, which runs every worker's terminal."]);
  assert.match(result.stdout, /^atomaut install OK: v0\.10\.0 installed/m, "the outcome is the install's own");
  assert.ok(result.stdout.indexOf("herdr is not installed") < result.stdout.indexOf("is not on your PATH"), "the notes come before the PATH line, between the steps and the outcome");
});

test("A11-223: with herdr on PATH install.sh says nothing of it, and --verbose shows its version", () => {
  const { home, repo, path } = fixture();
  const quiet = install({ home, path, repo });
  assert.equal(quiet.status, 0, quiet.stdout + quiet.stderr);
  assert.doesNotMatch(quiet.stdout, /herdr/);
  const verbose = install({ home, path, repo, args: ["--verbose"] });
  assert.match(verbose.stdout, /herdr 0\.9\.3/);
  assert.doesNotMatch(verbose.stdout, /herdr is not installed/);
});
