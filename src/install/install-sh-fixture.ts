/**
 * The scratch programs, release repository and runners the `install.sh` tests build in a temporary HOME, shared by install-sh.test.ts and install-sh-ui-build.test.ts.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readlinkSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import type { CommitReleaseInput, FixtureOptions, InstallInput, PushReleaseInput, StubInput, TerminalInstallInput } from "./install-sh-fixture.types.ts";

const INSTALL_SH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "install.sh");
const TAGS = ["v0.2.0", "v0.9.0", "v0.10.0", "v0.11.0-rc1"];
const BASH = "/bin/bash";
const GIT_ENV = sandboxGitEnvironment({ GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" });
export const PINNED_PNPM = "pnpm@10.34.5";
export const INSTALL_FLAGS = "install --prod --no-frozen-lockfile --ignore-scripts --ignore-workspace --silent";
/** Every program install.sh runs, other than node, npm and corepack, which a case chooses. */
export const TOOLS = ["git", "tar", "gzip", "curl", "grep", "sed", "sort", "tail", "head", "dirname", "mktemp", "mv", "rm", "mkdir", "cat", "chmod", "uname", "readlink"];

/** A CI runner sets NVM_DIR, which would make every Node fix `nvm install`: the fix a case expects is for the Node it builds, so these start empty. */
const NO_VERSION_MANAGER = { NVM_DIR: "", FNM_DIR: "", FNM_MULTISHELL_PATH: "" };

export const programPath = (name: string) => execFileSync("/bin/sh", ["-c", `command -v ${name}`], { encoding: "utf8" }).trim();

const gitIn = (cwd: string) => (arguments_: string[]) => execFileSync("git", arguments_, { cwd, env: GIT_ENV, stdio: "pipe" });

/**
 * A release, v0.12.0, whose package.json declares a dependency, pushed to the bare repository.
 * @param root the scratch folder that holds the working copy `work`
 * @param repository the bare repository the release is pushed to
 */
export const dependencyRelease = (root: string, repository: string): void => pushRelease({ root, repo: repository, tag: "v0.12.0", manifest: { dependencies: { leftpad: "^1.0.0" } } });

/**
 * A further release `tag`, whose package.json is `manifest` and whose `src/bin.ts` prints the tag, pushed to the bare repository.
 * @param options the release to push
 * @param options.root the scratch folder that holds the working copy `work`
 * @param options.repo the bare repository the tag is pushed to
 * @param options.tag the release tag to commit and push
 * @param options.manifest the package.json fields to add beyond name and type
 */
function pushRelease({ root, repo: repository, tag, manifest }: PushReleaseInput): void {
  const work = join(root, "work");
  commitRelease({ work, tag, manifest, bin: `console.log("fixture ${tag}");\n` });
  gitIn(work)(["push", "--quiet", repository, tag]);
}

/**
 * Commit and tag `tag` in the working repository `work`, with `manifest` as its package.json and `bin` as its `src/bin.ts`.
 * @param options the commit to make
 * @param options.work the working repository
 * @param options.tag the tag to put on the commit
 * @param options.manifest the package.json fields to add beyond name and type
 * @param options.bin the text of `src/bin.ts`
 */
function commitRelease({ work, tag, manifest, bin }: CommitReleaseInput): void {
  const git = gitIn(work);
  writeFileSync(join(work, "package.json"), `${JSON.stringify({ name: "atomaut", type: "module", ...manifest })}\n`);
  writeFileSync(join(work, "src", "bin.ts"), bin);
  git(["add", "-A"]);
  git(["-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "commit", "--quiet", "-m", tag]);
  git(["tag", tag]);
}

/**
 * A folder holding a `node` that says it is v22.11.0.
 * @param root the scratch folder the node folder is made in
 */
export function oldNodeDirectory(root: string): string {
  const directory = join(root, "old-node");
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "node"), "#!/bin/sh\necho v22.11.0\n", { mode: 0o755 });
  return directory;
}

export const launch = (home: string, path: string, arguments_: string[] = []) =>
  execFileSync(join(home, ".local", "bin", "atomaut"), arguments_, { encoding: "utf8", env: { HOME: home, PATH: path } }).trim();

/**
 * The folder `current` names, by its name under `versions/`.
 * @param home the temporary HOME that install.sh ran in
 * @param agentOrgHome the atomaut folder, ~/.atomaut unless a case moves it
 */
export const currentOf = (home: string, agentOrgHome = join(home, ".atomaut")) => readlinkSync(join(agentOrgHome, "tool", "current"));

export const lastLine = (text: string) => text.trimEnd().split("\n").at(-1) ?? "";
/** The escape character that starts a terminal control sequence. */
const ESCAPE_CHARACTER = "\u{1B}";
export const ESCAPE = `${ESCAPE_CHARACTER}[`;

/** What a terminal shows of `text`: no carriage returns, no colour codes. */
export const shown = (text: string) => text.replaceAll("\r", "").replaceAll(/\u{1B}\[[0-9;]*m/gu, "");

/** install.sh with a terminal for stdout, through util-linux `script`; null where this machine's `script` is not that one. */
export const IS_SCRIPT_UTIL_LINUX = /util-linux/.test(spawnSync("script", ["--version"], { encoding: "utf8" }).stdout ?? "");
export function installOnTerminal({ home, path, repo: repository, extra = {} }: TerminalInstallInput) {
  return spawnSync(programPath("script"), ["-qec", `${BASH} ${INSTALL_SH}`, "/dev/null"], {
    encoding: "utf8",
    env: { ...GIT_ENV, ...NO_VERSION_MANAGER, HOME: home, PATH: path, ATOMAUT_REPO: repository, ATOMAUT_HOME: "", ATOMAUT_HOST: "", TERM: "xterm", ...extra },
  });
}

/**
 * A release, v0.13.0, whose package.json declares a UI build, pushed to the bare repository.
 * @param root the scratch folder that holds the working copy `work`
 * @param repository the bare repository the release is pushed to
 */
export const uiRelease = (root: string, repository: string): void => pushRelease({ root, repo: repository, tag: "v0.13.0", manifest: { atomaut: { shipsUiBuild: true } } });

/**
 * `ATOMAUT_HOME: ""` above is the variable unset as far as `${ATOMAUT_HOME:-...}` reads it, so the default home is what is tested.
 * `path` holds node, the tools and an `npm` (so preflight finds a way to run pnpm); `bare` holds node and the tools only, with no way to run pnpm.
 * A herdr is on every PATH unless a case turns it off, because without one install.sh ends with a note that the exact-output cases do not expect.
 * @param options the settings for this fixture
 * @param options.herdr whether a herdr is on the PATH, true unless a case turns it off
 */
export function fixture({ herdr = true }: FixtureOptions = {}) {
  const root = temporaryDirectory("install-sh-");
  const home = join(root, "home");
  mkdirSync(home);
  const bare = `${nodeDirectory(root)}:${toolsDirectory(root)}${herdr ? `:${herdrDirectory(root)}` : ""}`;
  return { root, home, repo: releaseRepository(root), bare, path: `${stub({ root, folder: "default-npm", name: "npm" })}:${bare}` };
}

/**
 * A folder holding a `herdr` that prints the version it is told to.
 * @param root the scratch folder the herdr folder is made in
 * @param version the version the herdr prints
 */
function herdrDirectory(root: string, version = "0.9.3"): string {
  const directory = join(root, "herdr-bin");
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "herdr"), `#!/bin/sh\necho "herdr ${version}"\n`, { mode: 0o755 });
  return directory;
}

/**
 * A folder holding one stub program that records its arguments in `<root>/<name>-args`, and makes `node_modules` when it is not told to fail.
 * @param options the stub and its settings
 * @param options.root the scratch folder the stub's folder is made in
 * @param options.folder the name of the folder made under root
 * @param options.name the program the stub stands in for, npm or corepack
 * @param options.fails whether the stub exits 1 instead of making node_modules
 */
export function stub({ root, folder, name, fails = false }: StubInput): string {
  const directory = join(root, folder);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, name), `#!/bin/sh\necho "$@" > "${join(root, `${name}-args`)}"\n${fails ? "exit 1\n" : "mkdir -p node_modules\nexit 0\n"}`, { mode: 0o755 });
  return directory;
}

/**
 * A folder holding `node`, a link to the node running this test.
 * @param root the scratch folder the bin folder is made in
 */
function nodeDirectory(root: string): string {
  const bin = join(root, "path-bin");
  mkdirSync(bin, { recursive: true });
  symlinkSync(process.execPath, join(bin, "node"));
  return bin;
}

/**
 * A folder holding only the programs install.sh runs, linked in, so a PATH made of it finds no npm and no corepack.
 * @param root the scratch folder the tools folder is made in
 */
export function toolsDirectory(root: string): string {
  const directory = join(root, "tools");
  if (!existsSync(directory)) {
    mkdirSync(directory);
    for (const name of TOOLS) symlinkSync(programPath(name), join(directory, name));
  }
  return directory;
}

/**
 * A bare repository holding one commit per tag.
 * @param root the scratch folder the working copy and the bare repository are made in
 */
function releaseRepository(root: string): string {
  const work = join(root, "work");
  const bare = join(root, "atomaut.git");
  mkdirSync(join(work, "src"), { recursive: true });
  gitIn(work)(["init", "--quiet", "--initial-branch=main"]);
  for (const tag of TAGS) commitRelease({ work, tag, manifest: {}, bin: `console.log("fixture ${tag}", process.env.ATOMAUT_HOME, process.argv.slice(2).join(" "));\n` });
  gitIn(root)(["clone", "--quiet", "--bare", work, bare]);
  return bare;
}

export function install({ home, path, repo: repository, args: arguments_ = [], extra = {} }: InstallInput) {
  return spawnSync(BASH, [INSTALL_SH, ...arguments_], {
    encoding: "utf8",
    env: { ...GIT_ENV, ...NO_VERSION_MANAGER, HOME: home, PATH: path, ATOMAUT_REPO: repository, ATOMAUT_HOME: "", ATOMAUT_HOST: "", ...extra },
  });
}
