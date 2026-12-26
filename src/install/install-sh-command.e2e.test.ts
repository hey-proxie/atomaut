// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- install.sh runs against a bare repository this file builds, in a temporary HOME; nothing reaches the network, `gh`, the real home or a real terminal
/**
 * AN INSTALL ENDS BY CHECKING THE `atomaut` THE PERSON'S SHELL RUNS (A11-285).
 *
 * The case that happened on 2026-10-25: `agent-org` was an alias in `~/.zshrc` to an old checkout. Here `install.sh` runs for real against a fixture release, with a stand-in `zsh` that answers
 * `type atomaut` from the files in the home the way zsh would, and ends with the shim in place and the alias line replaced and backed up. The fixture release's `src/bin.ts` hands every command to
 * this checkout's own bin, so the check that runs is the one under test. The run has no controlling terminal (`detached`), so nobody is asked: the unattended path, which replaces and says so.
 *
 * END TO END: every case runs the script itself. The releases are made once, and each case gets a copy, which keeps the file under its 50 programs (src/test-host/test-spawn-limit.ts).
 */
import { test } from "node:test";
import type { ReleaseOptions } from "./install-sh-command.types.ts";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { copiedRepository } from "../lib/test-runs/copied-repository-fixture.ts";
import { programPath } from "./install-sh-fixture.ts";
import { launcherText } from "./shell-command/launcher.ts";

const INSTALL_SH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "install.sh");
const REAL_BIN = join(dirname(INSTALL_SH), "src", "bin.ts");
const GIT_ENV = sandboxGitEnvironment({ GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" });
const PROGRAMS = ["git", "tar", "gzip", "curl", "grep", "sed", "sort", "tail", "head", "dirname", "mktemp", "mv", "rm", "mkdir", "cat", "chmod", "uname", "readlink", "date", "basename"];
/** spawnSync takes `detached` at run time though its types omit it: the child becomes a session leader, so it has no controlling terminal and `/dev/tty` cannot be opened. */
const NO_CONTROLLING_TERMINAL: object = { detached: true };
const ORIGINAL_ALIAS = "alias atomaut='node ~/old/agent-org/src/bin.ts'";

const git = (cwd: string, ...commandArguments: string[]): string => execFileSync("git", ["-c", "user.name=f", "-c", "user.email=f@example.invalid", ...commandArguments], { cwd, env: GIT_ENV, encoding: "utf8" }).trim();

/** A stand-in `zsh`: `type atomaut` answered from the start-up file and the shim's folder, as zsh would, with the file's own noise first. */
const STAND_IN_ZSH = `#!/bin/sh
rc="\${ZDOTDIR:-$HOME}/.zshrc"
echo "welcome back"
if [ -f "$rc" ] && grep -q '^alias atomaut=' "$rc"; then
  printf 'atomaut is an alias for %s\\n' "$(sed -n "s/^alias atomaut='\\(.*\\)'$/\\1/p" "$rc")"
elif [ -x "$HOME/.local/bin/atomaut" ]; then
  printf 'atomaut is %s\\n' "$HOME/.local/bin/atomaut"
else
  echo "atomaut not found"
fi
`;

/** An install over a home whose `.zshrc` holds `rcText`. */
function installOver(rcText: string) {
  const sandbox = world();
  writeFileSync(join(sandbox.home, ".zshrc"), rcText);
  const result = sandbox.install();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  return { sandbox, result };
}

/** A bare repository with one release, v0.10.0, whose bin forwards to this checkout's, and a working copy of an older one (v0.2.0) as the checkout the alias names. Built once for the file. */
const releasedWorld = copiedRepository("install-sh-command-", (root) => {
  const home = join(root, "home");
  mkdirSync(join(home, "old"), { recursive: true });
  releaseBoth(join(root, "work"));
  git(root, "clone", "--quiet", "--bare", join(root, "work"), "agent-org.git");
  git(home, "clone", "--quiet", join(root, "work"), join(home, "old", "agent-org"));
  git(join(home, "old", "agent-org"), "checkout", "--quiet", "v0.2.0");
  standIns(root);
  return { root, home };
});

/**
 * The working copy the releases are cut in: v0.2.0, with no command check, then v0.10.0, whose bin forwards to this checkout's.
 * @param work the folder it is made in
 */
function releaseBoth(work: string): void {
  mkdirSync(join(work, "src", "install"), { recursive: true });
  git(work, "init", "--quiet", "--initial-branch=main");
  release(work, "v0.2.0", { bin: `console.log("old");\n`, withCheck: false });
  release(work, "v0.10.0", { bin: `import { spawnSync } from "node:child_process";\nprocess.exit(spawnSync(process.execPath, [${JSON.stringify(REAL_BIN)}, ...process.argv.slice(2)], { stdio: "inherit" }).status ?? 1);\n` });
}

/**
 * Commits and tags `tag` in `work`.
 * @param work the working repository
 * @param tag the release tag
 * @param options what the release holds
 * @param options.bin the text of `src/bin.ts`
 * @param options.withCheck whether it carries the command check
 */
function release(work: string, tag: string, { bin, withCheck = true }: ReleaseOptions): void {
  writeFileSync(join(work, "package.json"), `${JSON.stringify({ name: "atomaut", type: "module", version: tag.slice(1) })}\n`);
  writeFileSync(join(work, "src", "bin.ts"), bin);
  const check = join(work, "src", "install", "shell-command-cli.ts");
  if (withCheck) writeFileSync(check, `// the release carries the command check: install.sh looks for this file\n`);
  else rmSync(check, { force: true });
  git(work, "add", "-A");
  git(work, "commit", "--quiet", "-m", tag);
  git(work, "tag", tag);
}

/**
 * The PATH folder, holding node, the programs install.sh runs and a stand-in npm, and the folder holding the stand-in zsh.
 * @param root the scratch folder both are made in
 */
function standIns(root: string): void {
  const bin = join(root, "path-bin");
  mkdirSync(bin);
  symlinkSync(process.execPath, join(bin, "node"));
  for (const name of PROGRAMS) symlinkSync(programPath(name), join(bin, name));
  writeFileSync(join(bin, "npm"), "#!/bin/sh\nmkdir -p node_modules\n", { mode: 0o755 });
  mkdirSync(join(root, "shell"));
  writeFileSync(join(root, "shell", "zsh"), STAND_IN_ZSH, { mode: 0o755 });
}

/** A copy of the released world, and the install that runs over it. */
function world() {
  const { root, home } = releasedWorld();
  const [bin, zshDirectory] = [join(root, "path-bin"), join(root, "shell")];
  const install = (extra: Record<string, string> = {}, commandArguments: string[] = []) => spawnSync("/bin/bash", [INSTALL_SH, ...commandArguments], {
    encoding: "utf8", ...NO_CONTROLLING_TERMINAL,
    env: { ...GIT_ENV, NVM_DIR: "", FNM_DIR: "", FNM_MULTISHELL_PATH: "", HOME: home, PATH: bin, SHELL: join(zshDirectory, "zsh"), ATOMAUT_REPO: join(root, "agent-org.git"), ATOMAUT_HOME: "", ATOMAUT_HOST: "", ...extra },
  });
  return { root, home, install, shim: join(home, ".local", "bin", "atomaut"), agentOrgHome: join(home, ".atomaut") };
}

test("an install on a machine with an alias to an old checkout ends with the shim in place, and the alias line replaced and backed up", () => {
  const rcText = `export A=1\n${ORIGINAL_ALIAS}\nexport B=2\n`;
  const { sandbox, result } = installOver(rcText);
  assert.equal(readFileSync(sandbox.shim, "utf8"), launcherText({ agentOrgHome: sandbox.agentOrgHome, current: join(sandbox.agentOrgHome, "tool", "current") }), "the shim is in place");
  const lines = readFileSync(join(sandbox.home, ".zshrc"), "utf8").split("\n");
  assert.deepEqual(lines.slice(0, 2), ["export A=1", `# atomaut (A11-285): replaced by the installed command ~/.local/bin/atomaut on ${new Date().toISOString().slice(0, 10)}; was:`]);
  assert.equal(lines[2], `# ${ORIGINAL_ALIAS}`, "the alias line is commented out, not deleted");
  assert.equal(lines[3], "export B=2");
  const [backup, ...more] = readdirSync(sandbox.home).filter((name) => name.startsWith(".zshrc.before-atomaut-"));
  assert.deepEqual(more, []);
  assert.equal(readFileSync(join(sandbox.home, backup), "utf8"), rcText, "the backup holds the original file");
  assert.match(result.stdout, /Checked the atomaut command/);
  assert.match(result.stdout, /atomaut: commented out ~\/\.zshrc:2 \(the whole file is kept as ~\/\.zshrc\.before-atomaut-/);
  assert.match(result.stdout, /no terminal to ask on, so it is replaced without asking/);
  assert.match(result.stdout, /atomaut install OK/);
});

test("an install whose shell already runs the shim changes no start-up file and reports success", () => {
  const rcText = "export A=1\n";
  const { sandbox, result } = installOver(rcText);
  assert.equal(readFileSync(join(sandbox.home, ".zshrc"), "utf8"), rcText);
  assert.deepEqual(readdirSync(sandbox.home).filter((name) => name.includes("before-atomaut")), []);
  assert.match(result.stdout, /atomaut install OK/);
});

test("an alias the install cannot replace (its file is outside the home folder) ends in failure, never in success", () => {
  const sandbox = world();
  const system = join(sandbox.root, "system-zsh");
  mkdirSync(system);
  writeFileSync(join(system, ".zshrc"), `${ORIGINAL_ALIAS}\n`);
  const result = sandbox.install({ ZDOTDIR: system });
  assert.equal(result.status, 1, result.stdout);
  assert.doesNotMatch(result.stdout, /atomaut install OK/);
  for (const said of [/atomaut install FAILED: /, /is an alias, defined at .*\.zshrc:1; it runs ~\/old\/agent-org \(v0\.2\.0, against the installed v0\.10\.0\)/, /is outside your home folder \(or cannot be read\), so it is left as it is/]) {
    assert.match(result.stdout, said);
  }
  assert.equal(readFileSync(join(system, ".zshrc"), "utf8"), `${ORIGINAL_ALIAS}\n`, "a file outside home is never edited");
  assert.equal(existsSync(join(sandbox.agentOrgHome, "tool", "current")), true, "atomaut itself is installed; only the shell's command is wrong");
});

test("a release that has no command check is installed as it always was, without comparing the shell's atomaut", () => {
  const sandbox = world();
  const old = sandbox.install({}, ["--version", "v0.2.0"]);
  assert.equal(old.status, 0, old.stdout + old.stderr);
  assert.doesNotMatch(old.stdout, /Checked the atomaut command/);
});
