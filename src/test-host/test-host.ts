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
 *     and the environment names it for a host a test writes itself (`lib/test-run-state.ts`): with none, every reader of the org's state resolves to
 *     the machine's `~/.cache/atomaut` (HEY-96).
 *   - THE HOME (A11-587): `HOME` is an empty directory of the run's too, and a ticket run's variables (`ATOMAUT_TICKET`, `GH_CONFIG_DIR`) are taken out. On the
 *     agents host a test run otherwise read the machine's `~/.cache/atomaut` (its canary turns the gate's flags ON) and ran as the ticket worker; CI has neither.
 *     So are the variables the host's `gh` wrapper routes by (`GH_ROUTING_ENV`, HEY-133), so that the wrapper refuses a `gh` call that inherits the run's environment, and sends nothing.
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
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { browsersPath, namedFolder } from "../lib/playwright-browsers-path.ts";
import { DECLARATION_IN_SETTINGS, SETTINGS_FOLDER, settingsRootsIn } from "../lib/settings-root.ts";
import { TEST_RUN_HOME_ENV, TEST_STATE_DIR_ENV } from "../lib/test-run-state.ts";
import { cloneProjectTree, type Git, namedTreeIn, PROJECT_TREE_ENV, ProjectTreeRefusal } from "./test-host-project-tree.ts";

/** The host file the run laid. A process whose `ATOMAUT_HOST` is this one already has its fixture, so it lays nothing and watches nothing of it. */
export const TEST_HOST_LAID_ENV = "ATOMAUT_TEST_HOST_LAID";
/** A ticket worker's other name for the live host file (`ticket-mode/worktree-command.ts`): taken out of a test run, not replaced. */
const TICKET_HOST_ENV = "ATOMAUT_TICKET_HOST";
/**
 * A TICKET RUN'S VARIABLES THAT NEVER REACH A TEST (A11-587), taken out of the run's environment and never replaced. CI has none of them. A test that finds
 * `ATOMAUT_TICKET` runs `project-config.ts` in ticket-only mode, and one that finds `GH_CONFIG_DIR` runs its `gh` as the workers' account.
 */
const TICKET_RUN_ENV = [TICKET_HOST_ENV, "ATOMAUT_TICKET", "GH_CONFIG_DIR"] as const;
/**
 * WHAT THE `gh` WRAPPER ROUTES BY BESIDES `GH_CONFIG_DIR` (HEY-133), taken out of the run's environment the same way. On the agents host the `gh` first on `PATH` is
 * `plugins/github/wrapper/gh`: a call with no `GH_CONFIG_DIR` goes to the workers' App when `HERDR_WORKSPACE_ID` is set, and `ATOMAUT_GH_ROLE` names a role's App
 * outright. With `GH_CONFIG_DIR` and the workspace id both gone the wrapper refuses before `gh-real` and before its ledger. CI has neither variable.
 */
const GH_ROUTING_ENV = ["HERDR_WORKSPACE_ID", "ATOMAUT_GH_ROLE"] as const;
/** WHAT A REVIEWER'S SEAT CARRIES: the instance its verdict door claims as. A test that runs the door with it sees one `gh` call more than CI does. */
const REVIEWER_SEAT_ENV = ["ATOMAUT_INSTANCE"] as const;
/**
 * WHAT A RUN READS FROM THE MACHINE'S HOME THAT IS NOT THE MACHINE'S STATE (A11-587): variable -> the path under the machine's home that it names when the
 * caller names none. They are caches the run reads, and a `HOME` of the run's own would hide them: `pnpm --offline` finds neither its corepack copy nor its
 * store, which fails `installed-layout.e2e.test.ts` and `release-dry-run.e2e.test.ts`. pnpm 12 reads `pnpm_config_*` and ignores `npm_config_*` (HEY-111), so both are named. PLAYWRIGHT'S BROWSERS (HEY-111) are the same: it looks for them under `HOME`, so
 * the `ui` page tests found no Chromium in the run's empty home (`Executable doesn't exist at .../user-home/.cache/ms-playwright`). `giveRunHome` names where
 * they are under the machine's home, from `browsersPath`, as the one answer to where that is. `A11Y_PRIVATE_TMP_BASE` is where `private-tmp.ts` makes the run's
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

/** What this file changes of a laid host file; every other field is carried as it is. */
type LaidHost = { projects: Array<{ checkout: string }>; stateDir?: string };

/**
 * rstest's globalSetup entry: it runs before any test file loads, and returns the teardown. It LAYS ITS OWN HOST WHATEVER IT INHERITS. The teardown
 * THROWS on a changed watched file, which is what fails the run: rstest runs it in a process of its own, whose exit code is not the run's.
 */
export default async function setup(): Promise<() => void> {
  const changed = await watchRun(process.env);
  const remove = layTestHost(process.env);
  return () => {
    const paths = changed();
    remove();
    if (paths.length > 0) throw new Error(paths.map(changedLine).join("\n"));
  };
}

/** The `node --import` entry: unless `env` already names the laid host, watch the live one, lay a fixture, and check and remove it when the process exits. */
export async function preloadTestHost(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  if (env[TEST_HOST_LAID_ENV] && env[TEST_HOST_LAID_ENV] === env.ATOMAUT_HOST) {
    dropAgentRunVariables(env);
    return;
  }
  const changed = await watchRun(env);
  const remove = layOrExit(env);
  process.once("exit", () => {
    remove();
    failOn(changed());
  });
}

/** `layTestHost` of `env` for the preload: a refused checkout is said in its one line, not as a stack, and ends the process before any test loads. */
function layOrExit(env: NodeJS.ProcessEnv): () => void {
  try {
    return layTestHost(env);
  } catch (error) {
    return exitOnRefusal(error);
  }
}

/** Say the refusal `error` in its one line and end the process; any other error is thrown on. */
function exitOnRefusal(error: unknown): never {
  if (!(error instanceof ProjectTreeRefusal)) throw error;
  console.error(error.message);
  process.exit(1);
}

/** Watch the live host and the named checkout `env` leads to. Returns what names the files that differ now, each once. */
async function watchRun(env: NodeJS.ProcessEnv): Promise<() => string[]> {
  const live = await watchLiveHost(env);
  const named = watchNamedTree(env);
  return () => [...new Set([...live(), ...named()])];
}

/** Say each of `paths`, the watched files that changed, and fail this process when there is one. */
function failOn(paths: readonly string[]): void {
  if (paths.length === 0) return;
  console.error(paths.map(changedLine).join("\n"));
  process.exitCode = 1;
}

/**
 * Fingerprint the files of the live host `env` leads to: the host file the tool would read (`ATOMAUT_HOST`, or when unset its fallbacks under
 * `home`), the one a ticket run is given, and each one's project declarations. Returns what names the files that differ now. The host a run laid is
 * not live and is not watched. With `ATOMAUT_HOST` unset the instance's host file is watched too: the launcher may export `<home>/host.json`
 * while the fallbacks answer with the file a `host:install` unit names. `install/paths.ts` is imported here and not above: it reaches the plugin
 * registry, which a worker that is already laid must not load ahead of its test file.
 */
export async function watchLiveHost(env: NodeJS.ProcessEnv, home: string = homedir()): Promise<() => string[]> {
  const { hostFilePath, instanceHostFilePath } = await import("../install/paths.ts");
  const instance = env.ATOMAUT_HOST ? undefined : instanceHostFilePath(env, home);
  const hosts = [hostFilePath(env, home), instance, env[TICKET_HOST_ENV]].filter((host): host is string => Boolean(host) && host !== env[TEST_HOST_LAID_ENV]);
  return watchFiles(new Set(hosts.flatMap((host) => [host, ...declarationsOf(host)])));
}

/**
 * Fingerprint the declarations of the checkout `env` names on purpose, which may be a live project's own. The run is given a clone, so a change here
 * came past it. Returns what names the files that differ now.
 */
export function watchNamedTree(env: NodeJS.ProcessEnv): () => string[] {
  const tree = namedTreeIn(env);
  return watchFiles(tree === null ? [] : [join(tree, DECLARATION_IN_SETTINGS), join(tree, SETTINGS_FOLDER, "host.json")]);
}

/** Fingerprint `paths` as they are now, and return what names those that differ when it is called. */
function watchFiles(paths: Iterable<string>): () => string[] {
  const before = [...paths].map((path) => ({ path, was: fingerprintOf(path) }));
  return () => before.filter(({ path, was }) => fingerprintOf(path) !== was).map(({ path }) => path);
}

/** The `project.json` of every project `hostFile` names. A file that cannot be read names none. */
function declarationsOf(hostFile: string): string[] {
  try {
    return settingsRootsIn(readFileSync(hostFile, "utf8")).map(({ root }) => join(root, DECLARATION_IN_SETTINGS));
  } catch {
    return [];
  }
}

/** The contents of `path` as one comparable word, read through any symlink. A file that is not there, or cannot be read, is a state of its own. */
function fingerprintOf(path: string): string {
  try {
    return createHash("sha256").update(readFileSync(path)).digest("hex");
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? "absent" : "unreadable";
  }
}

/**
 * Point `env` at a fixture host laid in a new temporary directory, and away from the live one. When `env` names a checkout, the host's project is a
 * clone of it. `git` commits the fixture and clones, the machine's when absent. Returns what removes the directory.
 */
export function layTestHost(env: NodeJS.ProcessEnv, git?: Git): () => void {
  const scratch = mkdtempSync(join(tmpdir(), "agent-org-test-host-"));
  const remove = () => rmSync(scratch, { recursive: true, force: true });
  removingOnThrow(remove, () => layTestHostIn(scratch, env, git));
  return remove;
}

/** Do `lay`, and call `remove` when it throws. */
function removingOnThrow(remove: () => void, lay: () => void): void {
  try {
    lay();
  } catch (error) {
    remove();
    throw error;
  }
}

/** Lay the run's host and home under `scratch` with `git`, and name them in `env`. */
function layTestHostIn(scratch: string, env: NodeJS.ProcessEnv, git: Git | undefined): void {
  const hostFile = layFixtureProject(TOOL_ROOT, join(scratch, "project"), git);
  serveNamedTree(env, { hostFile, into: join(scratch, "project-tree") }, git);
  const home = join(scratch, "home");
  mkdirSync(home);
  writeFileSync(join(home, "host-file"), `${hostFile}\n`);
  Object.assign(env, { ATOMAUT_HOST: hostFile, ATOMAUT_HOME: home, [TEST_HOST_LAID_ENV]: hostFile, ATOMAUT_UNDER_TEST: "1" });
  giveRunHome(env, join(scratch, "user-home"));
  giveRunStateDir(env, hostFile, join(scratch, "state"));
  dropAgentRunVariables(env);
}

/** Take out of `env` what an agent's run carries and no test may see: a ticket run's variables, the ones `gh` is routed by, and a reviewer seat's. */
function dropAgentRunVariables(env: NodeJS.ProcessEnv): void {
  for (const name of [...TICKET_RUN_ENV, ...GH_ROUTING_ENV, ...REVIEWER_SEAT_ENV]) Reflect.deleteProperty(env, name);
}

/**
 * Make `home`, a new empty directory, the `HOME` of `env`'s run, as CI's runner home holds no a11ign state: the `stateEntryPath` fallback, the readers of
 * `~/.cache/atomaut` and `~/.config/systemd/user` then find nothing of the machine's. What the run reads from the machine's own home stays where it was
 * (`KEPT_UNDER_MACHINE_HOME`, and Playwright's browsers), unless the caller named it.
 */
function giveRunHome(env: NodeJS.ProcessEnv, home: string): void {
  const machine = env.HOME ?? homedir();
  const kept = KEPT_UNDER_MACHINE_HOME.filter(([name]) => !env[name]).map(([name, path]) => [name, join(machine, ...path)] as const);
  mkdirSync(home);
  Object.assign(env, Object.fromEntries(kept), browsersUnderMachineHome(env, machine), { HOME: home });
}

/**
 * `PLAYWRIGHT_BROWSERS_PATH` for a run whose `HOME` is not the machine's (HEY-111): the default folder under `machine`, the machine's home, so the page tests find the Chromium
 * installed there. Nothing, when `env` already says where Playwright looks and the run's `HOME` does not change that: a named folder (`0` is its folder inside
 * its own package) by the first of the three variables that is set, as `browsersPath` reads them, so an empty `PLAYWRIGHT_BROWSERS_PATH` is not replaced by an npm one, or, on Linux, `XDG_CACHE_HOME`.
 */
function browsersUnderMachineHome(env: NodeJS.ProcessEnv, machine: string): { PLAYWRIGHT_BROWSERS_PATH?: string } {
  const decided = namedFolder(env) || (process.platform === "linux" && env.XDG_CACHE_HOME);
  return decided ? {} : { PLAYWRIGHT_BROWSERS_PATH: browsersPath(env, { home: machine, platform: process.platform, playwrightCore: join(TOOL_ROOT, "node_modules", "playwright-core") }) };
}

/**
 * When `env` names a checkout, make the project of `hostFile` a clone of it, laid `into`. `env` then names the clone, so that no test is told where the
 * checkout is, and a child of the run that starts in another directory still finds what it was named. `git` clones it.
 */
function serveNamedTree(env: NodeJS.ProcessEnv, { hostFile, into }: { hostFile: string; into: string }, git: Git | undefined): void {
  const tree = namedTreeIn(env);
  if (tree === null) return;
  nameCheckout(hostFile, cloneProjectTree(tree, into, git));
  Object.assign(env, { [PROJECT_TREE_ENV]: into });
}

/** Make `checkout` the one the first project of `hostFile` names. */
function nameCheckout(hostFile: string, checkout: string): void {
  amendHost(hostFile, (host) => ({ ...host, projects: host.projects.map((project, index) => (index === 0 ? { ...project, checkout } : project)) }));
}

/** Make `stateDir` the run's state directory: the one the host of `hostFile` declares, and the one `env` names for a host that declares none. */
function giveRunStateDir(env: NodeJS.ProcessEnv, hostFile: string, stateDir: string): void {
  mkdirSync(stateDir);
  amendHost(hostFile, (host) => ({ ...host, stateDir }));
  Object.assign(env, { [TEST_STATE_DIR_ENV]: stateDir, [TEST_RUN_HOME_ENV]: env.HOME ?? homedir() });
}

/** Rewrite the host file at `hostFile` as `amend` of what it declares. */
function amendHost(hostFile: string, amend: (host: LaidHost) => LaidHost): void {
  const host = JSON.parse(readFileSync(hostFile, "utf8")) as LaidHost;
  writeFileSync(hostFile, `${JSON.stringify(amend(host), null, 2)}\n`);
}

/**
 * The project CI's `suite` job runs the suite against: the committed fixture of the tool at `root`, copied `into` a directory, `git init`ed and
 * committed, its host declaration naming the copy. Returns the host file's path. The machine's own git settings stay out of the commit: a signing key
 * or a commit hook that fails would fail every test run. `git` runs those commands. The copy never maintains itself: the commit would otherwise start a DETACHED `git maintenance`,
 * which nothing awaits and which can write into the copy while its caller removes it (as in `lib/git-sandbox.ts`).
 */
export function layFixtureProject(root: string, into: string, git: Git = machineGit): string {
  cpSync(join(root, FIXTURE_PROJECT), into, { recursive: true });
  const hostFile = join(into, ".agent-org", "host.json");
  writeFileSync(hostFile, readFileSync(hostFile, "utf8").replaceAll("@@PROJECT@@", into));
  git(into, ["init", "-q"]);
  git(into, ["config", "maintenance.auto", "false"]);
  git(into, ["config", "gc.auto", "0"]);
  git(into, ["add", "-A"]);
  const own = ["user.name=fixture", "user.email=fixture@example.invalid", "commit.gpgsign=false", "core.hooksPath=/dev/null"];
  git(into, [...own.flatMap((setting) => ["-c", setting]), "commit", "-q", "-m", "the fixture project"]);
  return hostFile;
}

/** Run `git` with `args` in `root`, and throw what it said when it fails. */
function machineGit(root: string, args: readonly string[]): string {
  const result = spawnSync("git", args, { cwd: root, env: sandboxGitEnv(), encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr.trim()}`);
  return result.stdout;
}

/** What the run says of a watched file at `path` that changed. It does not say the run wrote it: the board, an update and a person write these files too. */
function changedLine(path: string): string {
  return `${path} changed while the tests ran, and no test may write it: it is a file of this machine's live host, or of the checkout the run was named. `
    + "Something else may have written it (the board, `doctor --fix`, an update, a person): compare it with what it should hold before you undo anything.";
}
