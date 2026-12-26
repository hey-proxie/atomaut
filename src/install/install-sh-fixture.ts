/**
 * The scratch programs, release repository and runners the `install.sh` tests build in a temporary HOME, shared by install-sh.e2e.test.ts, install-sh-ui-build.e2e.test.ts and install-sh-command.e2e.test.ts.
 *
 * A `*.e2e.test.ts` may start 50 programs, so the set-up here starts as few as it can: a program's path is looked up in this process, and each file builds its release repository once.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readlinkSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { copiedRepository } from "../lib/test-runs/copied-repository-fixture.ts";
import type { FixtureOptions, InstallInput, ReleaseCommit, StubInput, TerminalInstallInput } from "./install-sh-fixture.types.ts";

const INSTALL_SH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "install.sh");
const TAGS = ["v0.2.0", "v0.9.0", "v0.10.0", "v0.11.0-rc1"];
/** The releases a case cuts later: their commits are in the repository from the start, under `refs/held/`, where no clone or fetch sees them. */
const HELD: Partial<Record<string, Record<string, unknown>>> = { "v0.12.0": { dependencies: { leftpad: "^1.0.0" } }, "v0.13.0": { atomaut: { shipsUiBuild: true } } };
const BASH = "/bin/bash";
const GIT_ENV = sandboxGitEnvironment({ GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" });
export const PINNED_PNPM = "pnpm@10.34.5";
export const INSTALL_FLAGS = "install --prod --no-frozen-lockfile --ignore-scripts --ignore-workspace --silent";
/** Every program install.sh runs, other than node, npm and corepack, which a case chooses. */
export const TOOLS = ["git", "tar", "gzip", "curl", "grep", "sed", "sort", "tail", "head", "dirname", "mktemp", "mv", "rm", "mkdir", "cat", "chmod", "uname", "readlink"];

/** A CI runner sets NVM_DIR, which would make every Node fix `nvm install`: the fix a case expects is for the Node it builds, so these start empty. */
const NO_VERSION_MANAGER = { NVM_DIR: "", FNM_DIR: "", FNM_MULTISHELL_PATH: "" };

/**
 * Cuts the held release `tag` in the bare repository, as a push of the tag would.
 * @param repository the bare repository
 * @param tag the release tag, one of `HELD`
 */
const cutRelease = (repository: string, tag: string): void => cpSync(join(repository, "refs", "held", tag), join(repository, "refs", "tags", tag));

/**
 * A release, v0.12.0, whose package.json declares a dependency, pushed to the bare repository.
 * @param repository the bare repository the release is pushed to
 */
export const dependencyRelease = (repository: string): void => cutRelease(repository, "v0.12.0");

/**
 * A bare repository, `atomaut.git`, whose main holds one commit per tag, with a commit per held release beside it, written by one `git fast-import`.
 * @param root the folder it is made in
 */
function buildReleaseRepository(root: string): void {
  const bare = join(root, "atomaut.git");
  execFileSync("git", ["init", "--quiet", "--bare", "--initial-branch=main", bare], { cwd: root, env: GIT_ENV, stdio: "pipe" });
  const released = TAGS.map((tag) => ({ tag, ref: "refs/heads/main" }));
  const held = Object.keys(HELD).map((tag) => ({ tag, ref: `refs/held/${tag}` }));
  const commits = [...released, ...held].map((release, at) => commitText({ ...release, mark: at + 1 }));
  const tags = TAGS.map((tag, at) => `reset refs/tags/${tag}\nfrom :${at + 1}\n\n`);
  const stream = [...commits, ...tags].join("");
  execFileSync("git", ["fast-import", "--quiet"], { cwd: bare, env: GIT_ENV, input: stream, stdio: "pipe" });
}

/**
 * One commit of a `git fast-import` stream, on `ref`, after the commit before it: `package.json` and a `src/bin.ts`.
 * @param commit the commit to write
 * @param commit.tag the release it is, which is its message
 * @param commit.ref the ref that names it
 * @param commit.mark its number in the stream, from 1
 */
function commitText({ tag, ref, mark }: ReleaseCommit): string {
  const held = HELD[tag];
  const manifest = `${JSON.stringify({ name: "atomaut", type: "module", ...held })}\n`;
  const printed = held === undefined ? `"fixture ${tag}", process.env.ATOMAUT_HOME, process.argv.slice(2).join(" ")` : `"fixture ${tag}"`;
  const bin = `console.log(${printed});\n`;
  const parent = mark > 1 ? `from :${mark - 1}\n` : "";
  return `commit ${ref}\nmark :${mark}\ncommitter fixture <fixture@example.invalid> 0 +0000\n${data(tag)}${parent}M 644 inline package.json\n${data(manifest)}M 644 inline src/bin.ts\n${data(bin)}\n`;
}

/** `text` as a `git fast-import` stream carries it. */
const data = (text: string) => `data ${Buffer.byteLength(text)}\n${text}\n`;

const releaseCopy = copiedRepository("install-sh-", (root) => {
  buildReleaseRepository(root);
  return { root };
});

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
 * Where `command -v` would find `name` on this process's PATH, looked up without starting a shell.
 * @param name the program's name
 */
export function programPath(name: string): string {
  const directories = (process.env.PATH ?? "").split(delimiter);
  const found = directories.map((directory) => join(directory, name)).find(isProgram);
  if (found === undefined) throw new Error(`install-sh-fixture: no ${name} on PATH`);
  return found;
}

function isProgram(file: string): boolean {
  const found = statSync(file, { throwIfNoEntry: false });
  return found !== undefined && found.isFile() && (found.mode & 0o111) !== 0;
}

/**
 * A release, v0.13.0, whose package.json declares a UI build, pushed to the bare repository.
 * @param repository the bare repository the release is pushed to
 */
export const uiRelease = (repository: string): void => cutRelease(repository, "v0.13.0");

/**
 * `ATOMAUT_HOME: ""` above is the variable unset as far as `${ATOMAUT_HOME:-...}` reads it, so the default home is what is tested.
 * `path` holds node, the tools and an `npm` (so preflight finds a way to run pnpm); `bare` holds node and the tools only, with no way to run pnpm.
 * A herdr is on every PATH unless a case turns it off, because without one install.sh ends with a note that the exact-output cases do not expect.
 * @param options the settings for this fixture
 * @param options.herdr whether a herdr is on the PATH, true unless a case turns it off
 */
export function fixture({ herdr = true }: FixtureOptions = {}) {
  const { root } = releaseCopy();
  const home = join(root, "home");
  mkdirSync(home);
  const bare = `${nodeDirectory(root)}:${toolsDirectory(root)}${herdr ? `:${herdrDirectory(root)}` : ""}`;
  return { root, home, repo: join(root, "atomaut.git"), bare, path: `${stub({ root, folder: "default-npm", name: "npm" })}:${bare}` };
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

export function install({ home, path, repo: repository, args: arguments_ = [], extra = {} }: InstallInput) {
  return spawnSync(BASH, [INSTALL_SH, ...arguments_], {
    encoding: "utf8",
    env: { ...GIT_ENV, ...NO_VERSION_MANAGER, HOME: home, PATH: path, ATOMAUT_REPO: repository, ATOMAUT_HOME: "", ATOMAUT_HOST: "", ...extra },
  });
}
