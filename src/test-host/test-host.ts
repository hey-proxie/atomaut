/**
 * library + rstest globalSetup: every test run gets a FIXTURE HOST, whatever `ATOMAUT_HOST` the shell carries (HEY-74)
 *
 * THE INCIDENT (HEY-74, 2026-12-13): a worker's shell names the machine's live host file, a test run inherited it, and atomaut's real `project.json` was
 * replaced whole with a one-line test fixture. Nothing noticed until `host:install` rendered 14 units for `acme/widgets` a day later.
 *
 * TWO LAYERS, AND BOTH RUN EVERY TIME, ON A WORKER'S MACHINE AS IN CI:
 *   - THE OVERRIDE: the run lays its own copy of the fixture project and points `ATOMAUT_HOST` at it. SET AND NOT UNSET: unset, `install/paths.ts`
 *     goes looking for the live host again. `ATOMAUT_HOME` is a directory of the run's whose `host-file` names the fixture too, so code that drops
 *     `ATOMAUT_HOST` on purpose finds the fixture before it reaches the instance service's unit. The host declares a `stateDir` of the run's too,
 *     and the environment names it for a host a test writes itself (`lib/test-runs/test-run-state.ts`): with none, every reader of the org's state resolves to
 *     the machine's `~/.cache/atomaut` (HEY-96).
 *   - THE HOME (A11-587): `HOME` is an empty directory of the run's too, and a ticket run's variables (`ATOMAUT_TICKET`, `GH_CONFIG_DIR`) are taken out. On the
 *     agents host a test run otherwise read the machine's `~/.cache/atomaut` (its canary turns the gate's flags ON) and ran as the ticket worker; CI has neither.
 *     So are the variables the host's `gh` wrapper routes by (`GH_ROUTING_ENV`, HEY-133), so that the wrapper refuses a `gh` call that inherits the run's environment, and sends nothing.
 *   - THE SUITE SLOTS (HEY-505): a folder of the run's too. A test that takes a slot in its own process held one of the host's two until it ended, and two such tests waited for each
 *     other's while every run on the host waited for them. The run itself took its host slot before this is named.
 *   - THE SENTINEL: the files of the live host are fingerprinted before and after, and a run during which one changed fails. It only reads. It is what
 *     catches a write through a path the override did not cover.
 *
 * A RUN MAY BE POINTED AT A NAMED CHECKOUT ON PURPOSE (HEY-76, `test-host-project-tree.ts`): the fixture host then names a clone of it, and the sentinel
 * watches the named checkout's own declarations too. The host file stays the fixture's, so no run is handed a real one.
 *
 * `test-host-setup.ts` IS THE OTHER ENTRY, for `node --test` and for any worker the globalSetup did not reach.
 *
 * NOTHING HERE MAY IMPORT `project-config.ts` OR WHAT REACHES IT: that module resolves the project from `ATOMAUT_HOST` AS IT LOADS, before the override.
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { browsersPath, namedFolder } from "../lib/test-runs/playwright-browsers-path.ts";
import { TEST_RUN_HOME_ENV, TEST_STATE_DIR_ENV } from "../lib/test-runs/test-run-state.ts";
import { SLOT_DIR_ENV } from "../suite-slots/suite-slot-record/slot-folder.ts";
import { markRunRefused } from "./run-refusal.ts";
import type { AmendLaidHost, BrowsersEnvironment, LaidHost, LayStep, NamedTreeTarget, RemoveLaid } from "./test-host.types.ts";
import { dropAgentRunVariables, dropMemoryFolderVariables, dropRunVariables, TEST_HOST_LAID_ENV } from "./test-host/run-variables.ts";
import { changedLine, failOn, watchRun } from "./test-host/sentinel.ts";
import { cloneProjectTree, namedTreeIn, PROJECT_TREE_ENV, ProjectTreeRefusalError } from "./test-host/test-host-project-tree.ts";
import type { Git } from "./test-host/test-host-project-tree.types.ts";
/**
 * WHAT A RUN READS FROM THE MACHINE'S HOME THAT IS NOT THE MACHINE'S STATE (A11-587): variable -> the path under the machine's home that it names when the
 * caller names none. They are caches the run reads, and a `HOME` of the run's own would hide them: `pnpm --offline` finds neither its corepack copy nor its
 * store, which fails `installed-layout.e2e.test.ts` and `release-dry-run.e2e.test.ts`. pnpm 12 reads `pnpm_config_*` and ignores `npm_config_*` (HEY-111), so both are named. PLAYWRIGHT'S BROWSERS (HEY-111) are the same: it looks for them under `HOME`, so
 * the `ui` page tests found no Chromium in the run's empty home (`Executable doesn't exist at .../user-home/.cache/ms-playwright`). `giveRunHome` names where
 * they are under the machine's home, from `browsersPath`, as the one answer to where that is. `A11Y_PRIVATE_TMP_BASE` is where `private-temporary.ts` makes the run's
 * temporary directories, which #3849's tmpfiles rule ages out from there only.
 */
const KEPT_UNDER_MACHINE_HOME: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["A11Y_PRIVATE_TMP_BASE", [".cache", "atomaut", "tmp"]],
  ["COREPACK_HOME", [".cache", "node", "corepack"]],
  ["npm_config_store_dir", [".local", "share", "pnpm", "store"]],
  ["npm_config_cache_dir", [".cache", "pnpm"]],
  ["pnpm_config_store_dir", [".local", "share", "pnpm", "store"]],
  ["pnpm_config_cache_dir", [".cache", "pnpm"]],
];
const TOOL_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const FIXTURE_PROJECT = "src/packaging/fixtures/project-tree";

/**
 * rstest's globalSetup entry: it runs before any test file loads, and returns the teardown. It LAYS ITS OWN HOST WHATEVER IT INHERITS. The teardown
 * THROWS on a changed watched file, which is what fails the run: rstest runs it in a process of its own, whose exit code is not the run's.
 */
export default async function setup(): Promise<RemoveLaid> {
  const changed = await watchRun(process.env);
  const remove = layTestHost(process.env);
  return () => {
    const paths = changed();
    remove();
    if (paths.length === 0) return;
    markRunRefused();
    throw new Error(paths.map(changedLine).join("\n"));
  };
}

/**
 * The `node --import` entry: unless `env` already names the laid host, watch the live one, lay a fixture, and check and remove it when the process exits.
 * A run laid here also loses its session's memory folder, before the fixture's own folder is made. rstest's globalSetup does not come this way: its setup reads the folder to keep its run root in memory.
 * @param environment the environment the run is laid in, which the preload reads and changes
 * @param git the git the fixture host is made with, the machine's when absent
 */
export async function preloadTestHost(environment: NodeJS.ProcessEnv = process.env, git?: Git): Promise<void> {
  if (isLaidAlready(environment)) {
    dropAgentRunVariables(environment);
    return;
  }
  const changed = await watchRun(environment);
  const remove = layOrExit(environment, git);
  process.once("exit", () => {
    remove();
    failOn(changed());
  });
}

/**
 * Whether the environment names the laid host already, so this process is a run that was laid before.
 * @param environment the environment the run is laid in
 */
function isLaidAlready(environment: NodeJS.ProcessEnv): boolean {
  const laidHost = environment[TEST_HOST_LAID_ENV];
  return laidHost !== undefined && laidHost !== "" && laidHost === environment.ATOMAUT_HOST;
}

/**
 * `layTestHost` of `env` for the preload, once `env` has lost its session's memory folder: a refused checkout is said in its one line, not as a stack, and ends the process before any test loads.
 * @param environment the environment the run is laid in
 * @param git the git the fixture host is made with, when there is one
 */
function layOrExit(environment: NodeJS.ProcessEnv, git: Git | undefined): RemoveLaid {
  try {
    dropMemoryFolderVariables(environment);
    return layTestHost(environment, git);
  } catch (error) {
    return exitOnRefusal(error);
  }
}

/** Say the refusal `error` in its one line and end the process; any other error is thrown on. */
function exitOnRefusal(error: unknown): never {
  if (!(error instanceof ProjectTreeRefusalError)) throw error;
  console.error(error.message);
  process.exit(1);
}

/**
 * Point `env` at a fixture host laid in a new temporary directory, and away from the live one. When `env` names a checkout, the host's project is a
 * clone of it. `git` commits the fixture and clones, the machine's when absent. Returns what removes the directory.
 * @param environment the environment the fixture host is laid into
 */
export function layTestHost(environment: NodeJS.ProcessEnv, git?: Git): RemoveLaid {
  const scratch = mkdtempSync(join(tmpdir(), "agent-org-test-host-"));
  const remove = () => rmSync(scratch, { recursive: true, force: true });
  removingOnThrow(remove, () => layTestHostIn(scratch, environment, git));
  return remove;
}

/** Do `lay`, and call `remove` when it throws. */
function removingOnThrow(remove: RemoveLaid, lay: LayStep): void {
  try {
    lay();
  } catch (error) {
    remove();
    throw error;
  }
}

/**
 * Lay the run's host and home under `scratch` with `git`, and name them in `env`.
 * @param scratch the folder the run's host and home are laid under
 * @param environment the environment the fixture host is laid into
 * @param git the git the checkout is made with, when there is one
 */
function layTestHostIn(scratch: string, environment: NodeJS.ProcessEnv, git: Git | undefined): void {
  const hostFile = layFixtureProject(TOOL_ROOT, join(scratch, "project"), git);
  serveNamedTree(environment, { hostFile, into: join(scratch, "project-tree") }, git);
  const home = join(scratch, "home");
  mkdirSync(home);
  writeFileSync(join(home, "host-file"), `${hostFile}\n`);
  Object.assign(environment, { ATOMAUT_HOST: hostFile, ATOMAUT_HOME: home, [TEST_HOST_LAID_ENV]: hostFile, ATOMAUT_UNDER_TEST: "1" });
  giveRunHome(environment, join(scratch, "user-home"));
  giveRunStateDirectory(environment, hostFile, join(scratch, "state"));
  Object.assign(environment, { [SLOT_DIR_ENV]: join(scratch, "slots") });
  dropRunVariables(environment);
}

/**
 * Make `home`, a new empty directory, the `HOME` of `env`'s run, as CI's runner home holds no a11ign state: the `stateEntryPath` fallback, the readers of
 * `~/.cache/atomaut` and `~/.config/systemd/user` then find nothing of the machine's. What the run reads from the machine's own home stays where it was
 * (`KEPT_UNDER_MACHINE_HOME`, and Playwright's browsers), unless the caller named it.
 * @param environment the environment whose run is given its own home
 */
function giveRunHome(environment: NodeJS.ProcessEnv, home: string): void {
  const machine = environment.HOME ?? homedir();
  const kept = KEPT_UNDER_MACHINE_HOME.filter(([name]) => environment[name] === undefined || environment[name] === "").map(([name, path]) => [name, join(machine, ...path)] as const);
  mkdirSync(home);
  Object.assign(environment, Object.fromEntries(kept), browsersUnderMachineHome(environment, machine), { HOME: home });
}

/**
 * `PLAYWRIGHT_BROWSERS_PATH` for a run whose `HOME` is not the machine's (HEY-111): the default folder under `machine`, the machine's home, so the page tests find the Chromium
 * installed there. Nothing, when `env` already says where Playwright looks and the run's `HOME` does not change that: a named folder (`0` is its folder inside
 * its own package) by the first of the three variables that is set, as `browsersPath` reads them, so an empty `PLAYWRIGHT_BROWSERS_PATH` is not replaced by an npm one, or, on Linux, `XDG_CACHE_HOME`.
 * @param environment the environment that names where the browsers are, if anywhere
 */
function browsersUnderMachineHome(environment: NodeJS.ProcessEnv, machine: string): BrowsersEnvironment {
  const decided = namedFolder(environment) || (process.platform === "linux" && environment.XDG_CACHE_HOME);
  return decided ? {} : { PLAYWRIGHT_BROWSERS_PATH: browsersPath(environment, { home: machine, platform: process.platform, playwrightCore: join(TOOL_ROOT, "node_modules", "playwright-core") }) };
}

/**
 * When `env` names a checkout, make the project of `hostFile` a clone of it, laid `into`. `env` then names the clone, so that no test is told where the
 * checkout is, and a child of the run that starts in another directory still finds what it was named. `git` clones it.
 * @param environment the environment that names the checkout to serve
 */
function serveNamedTree(environment: NodeJS.ProcessEnv, { hostFile, into }: NamedTreeTarget, git: Git | undefined): void {
  const tree = namedTreeIn(environment);
  if (tree === null) return;
  nameCheckout(hostFile, cloneProjectTree(tree, into, git));
  Object.assign(environment, { [PROJECT_TREE_ENV]: into });
}

/** Make `checkout` the one the first project of `hostFile` names. */
function nameCheckout(hostFile: string, checkout: string): void {
  amendHost(hostFile, (host) => ({ ...host, projects: host.projects.map((project, index) => (index === 0 ? { ...project, checkout } : project)) }));
}

/**
 * Make `stateDir` the run's state directory: the one the host of `hostFile` declares, and the one `env` names for a host that declares none.
 * @param environment the environment the run's state directory is given to
 * @param hostFile the host file whose state folder is named
 * @param stateDirectory the folder the run's state is kept in
 */
function giveRunStateDirectory(environment: NodeJS.ProcessEnv, hostFile: string, stateDirectory: string): void {
  mkdirSync(stateDirectory);
  amendHost(hostFile, (host) => ({ ...host, stateDir: stateDirectory }));
  Object.assign(environment, { [TEST_STATE_DIR_ENV]: stateDirectory, [TEST_RUN_HOME_ENV]: environment.HOME ?? homedir() });
}

/** Rewrite the host file at `hostFile` as `amend` of what it declares. */
function amendHost(hostFile: string, amend: AmendLaidHost): void {
  const host = JSON.parse(readFileSync(hostFile, "utf8")) as LaidHost;
  writeFileSync(hostFile, `${JSON.stringify(amend(host), null, 2)}\n`);
}

/**
 * The project CI's `suite` job runs the suite against: the committed fixture of the tool at `root`, copied `into` a directory, `git init`ed and
 * committed, its host declaration naming the copy. Returns the host file's path. The machine's own git settings stay out of the commit: a signing key
 * or a commit hook that fails would fail every test run. `git` runs those commands. The copy never maintains itself: the commit would otherwise start a DETACHED `git maintenance`,
 * which nothing awaits and which can write into the copy while its caller removes it (as in `lib/git/git-sandbox.ts`).
 */
export function layFixtureProject(root: string, into: string, git: Git = machineGit): string {
  cpSync(join(root, FIXTURE_PROJECT), into, { recursive: true });
  const hostFile = join(into, ".agent-org", "host.json");
  writeFileSync(hostFile, readFileSync(hostFile, "utf8").split("@@PROJECT@@").join(into));
  git(into, ["init", "-q"]);
  git(into, ["config", "maintenance.auto", "false"]);
  git(into, ["config", "gc.auto", "0"]);
  git(into, ["add", "-A"]);
  const own = ["user.name=fixture", "user.email=fixture@example.invalid", "commit.gpgsign=false", "core.hooksPath=/dev/null"];
  git(into, [...own.flatMap((setting) => ["-c", setting]), "commit", "-q", "-m", "the fixture project"]);
  return hostFile;
}

/**
 * Run `git` with `args` in `root`, and throw what it said when it fails.
 * @param root the folder git runs in
 * @param commandArguments the arguments to run git with
 */
function machineGit(root: string, commandArguments: readonly string[]): string {
  const result = spawnSync("git", commandArguments, { cwd: root, env: sandboxGitEnvironment(), encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${commandArguments.join(" ")} failed: ${result.stderr.trim()}`);
  return result.stdout;
}
