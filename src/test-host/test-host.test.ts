/**
 * HEY-74: the fixture host a test run is given, and the sentinel that watches the live one. What needs real git or a process of its own is in `test-host.e2e.test.ts`.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { hostFilePath } from "../install/paths.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { present } from "../lib/present.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { browsersPath } from "../lib/test-runs/playwright-browsers-path.ts";
import { TEST_RUN_HOME_ENV } from "../lib/test-runs/test-run-state.ts";
import { TICKET_ENV } from "../ticket-mode/worktree-command.ts";
import { layTestHost, preloadTestHost, TEST_HOST_LAID_ENV, watchLiveHost } from "./test-host.ts";
import type { LaidHost } from "./test-host.types.ts";
import { memoryTreeGit } from "./tree-git-memory.test.support.ts";

const TOOL_ROOT = fileURLToPath(new URL("../../", import.meta.url));

/** Git for a laid host: the fixture's `init` and commit, which these tests read nothing of. Held to git by `tree-git.e2e.test.ts` and `test-host.e2e.test.ts`. */
const git = memoryTreeGit();

const declarationIn = (root: string) => join(root, ".agent-org", "project.json");

const stateDirectoryOf = (hostFile: string): string => (JSON.parse(readFileSync(hostFile, "utf8")) as Pick<LaidHost, "stateDir">).stateDir ?? "";

/**
 * A host file in `dir` naming `projects`, standing in for a machine's live one.
 * @param directory the directory the host is named in
 */
const hostNaming = (directory: string, projects: unknown) => write(join(directory, "host.json"), JSON.stringify({ projects }));

/** Write `text` at `path`, making its directory, and return the path. */
function write(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

test("layTestHost points the environment at a fixture under the temp directory and away from the live host, and removes it", () => {
  const environment: NodeJS.ProcessEnv = { ATOMAUT_HOST: "/live/host.json", ATOMAUT_HOME: "/live", [TICKET_ENV.host]: "/live/host.json" };
  const remove = layTestHost(environment, git);
  const hostFile = environment.ATOMAUT_HOST ?? "";
  assert.notEqual(hostFile, "/live/host.json");
  assert.ok(existsSync(hostFile), "the variable names a host file that is there");
  assert.equal(environment[TEST_HOST_LAID_ENV], hostFile);
  assert.equal(environment.ATOMAUT_UNDER_TEST, "1");
  assert.equal(Object.hasOwn(environment, TICKET_ENV.host), false, "the name a ticket run is given its live host by is gone");
  const home = environment.ATOMAUT_HOME ?? "";
  assert.ok(existsSync(home) && !existsSync(join(home, "host.json")), "the home is the run's own directory, not the live one");
  remove();
  assert.equal(existsSync(hostFile) || existsSync(home), false);
});

test("A11-587: the run's HOME is an empty directory of its own, which goes with the scratch directory, so no reader of `~/` finds the machine's state", () => {
  const machine = temporaryDirectory("test-host-machine-home-");
  const environment: NodeJS.ProcessEnv = { HOME: machine };
  assert.equal(environment.HOME, machine, "the control: the machine's home is what the run starts with");
  const remove = layTestHost(environment, git);
  const home = environment.HOME ?? "";
  const scratch = dirname(environment.ATOMAUT_HOME ?? "");
  assert.notEqual(home, machine);
  assert.ok(home.startsWith(`${scratch}${sep}`), `${home} is inside the laid scratch directory ${scratch}`);
  assert.deepEqual(readdirSync(home), [], "and it holds nothing, as CI's runner home holds no a11ign state");
  assert.equal(environment[TEST_RUN_HOME_ENV], home, "the state-directory fallback of a host with no `stateDir` is asked about this home (HEY-96)");
  remove();
  assert.equal(existsSync(home), false);
});

test("A11-587: what the run reads from the machine's home that is not its state stays under the machine's home, unless the caller named it", () => {
  const machine = temporaryDirectory("test-host-machine-caches-");
  const names = ["A11Y_PRIVATE_TMP_BASE", "COREPACK_HOME", "npm_config_store_dir", "npm_config_cache_dir"];
  const environment: NodeJS.ProcessEnv = { HOME: machine, COREPACK_HOME: "/named/corepack" };
  assert.deepEqual(names.filter((name) => environment[name] === undefined), [...names.slice(0, 1), ...names.slice(2)], "the control: three of the four are unset, one is named");
  const remove = layTestHost(environment, git);
  assert.equal(environment.A11Y_PRIVATE_TMP_BASE, join(machine, ".cache", "atomaut", "tmp"));
  assert.equal(environment.npm_config_store_dir, join(machine, ".local", "share", "pnpm", "store"));
  assert.equal(environment.npm_config_cache_dir, join(machine, ".cache", "pnpm"));
  assert.equal(environment.pnpm_config_store_dir, join(machine, ".local", "share", "pnpm", "store"), "HEY-111: pnpm 12 reads its own prefix, not npm_config_*");
  assert.equal(environment.pnpm_config_cache_dir, join(machine, ".cache", "pnpm"), "HEY-111: pnpm 12 reads its own prefix, not npm_config_*");
  assert.equal(environment.COREPACK_HOME, "/named/corepack", "a name the caller gave is not replaced");
  remove();
  const unnamed: NodeJS.ProcessEnv = { HOME: machine };
  layTestHost(unnamed, git)();
  assert.equal(unnamed.COREPACK_HOME, join(machine, ".cache", "node", "corepack"));
});

/**
 * `env` as the laid host leaves it, the host itself removed.
 * @param environment the environment the fixture host is laid into
 */
function layTestHostWith(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  layTestHost(environment, git)();
  return environment;
}

test("HEY-111: Playwright's browsers are looked for under the machine's home, not the run's empty one", () => {
  const machine = temporaryDirectory("test-host-machine-browsers-");
  const environment: NodeJS.ProcessEnv = { HOME: machine };
  assert.equal(environment.PLAYWRIGHT_BROWSERS_PATH, undefined, "the control: nothing names a folder before the call");
  layTestHost(environment, git)();
  assert.equal(environment.PLAYWRIGHT_BROWSERS_PATH, browsersPath({}, { home: machine, platform: process.platform, playwrightCore: join(TOOL_ROOT, "node_modules", "playwright-core") }));
  assert.notEqual(environment.HOME, machine, "the run's HOME is its own, so the default Playwright would compute from it is not this folder");
});

test("HEY-111: a folder the caller named for Playwright's browsers is not replaced, `0` included", () => {
  const named = ["/named/browsers", "0"];
  const laid = named.map((PLAYWRIGHT_BROWSERS_PATH) => layTestHostWith({ HOME: temporaryDirectory("test-host-named-browsers-"), PLAYWRIGHT_BROWSERS_PATH }));
  assert.deepEqual(laid.map((environment) => environment.PLAYWRIGHT_BROWSERS_PATH), named, "`0` is Playwright's folder inside its own package, which the run's HOME does not hide");
});

test("HEY-111: a variable that already says where Playwright looks is not covered by a folder of the run's", () => {
  const decidedElsewhere = process.platform === "linux" ? ["XDG_CACHE_HOME", "npm_config_playwright_browsers_path"] : ["npm_config_playwright_browsers_path"];
  const laid = decidedElsewhere.map((other) => layTestHostWith({ HOME: temporaryDirectory("test-host-decided-browsers-"), [other]: "/elsewhere" }));
  assert.deepEqual(laid.map((environment) => environment.PLAYWRIGHT_BROWSERS_PATH), decidedElsewhere.map(() => undefined), "the run's HOME does not hide what these name");
});

test("HEY-177: an empty PLAYWRIGHT_BROWSERS_PATH stops the chain, so an npm spelling after it does not stop the machine's folder being named", () => {
  const machine = temporaryDirectory("test-host-empty-primary-");
  const environment = layTestHostWith({ HOME: machine, PLAYWRIGHT_BROWSERS_PATH: "", npm_config_playwright_browsers_path: "/cfg" });
  assert.equal(environment.PLAYWRIGHT_BROWSERS_PATH, browsersPath({}, { home: machine, platform: process.platform, playwrightCore: join(TOOL_ROOT, "node_modules", "playwright-core") }), "Playwright reads the empty value and takes its default, which the run's HOME would otherwise move");
});

test("A11-587: a ticket run's variables and, HEY-133, the ones `gh` is routed by are taken out of the run's environment, by the laid host and by a preload that finds one laid", async () => {
  const agentRun = {
    ATOMAUT_TICKET: "A11-1", GH_CONFIG_DIR: "/workers/gh", ATOMAUT_TICKET_HOST: "/live/host.json", HERDR_WORKSPACE_ID: "w1", ATOMAUT_GH_ROLE: "workers", ATOMAUT_INSTANCE: "work",
  };
  const laying: NodeJS.ProcessEnv = { ...agentRun };
  assert.deepEqual(Object.keys(agentRun).filter((name) => laying[name] === undefined), [], "the control: each is set before the call");
  layTestHost(laying, git)();
  assert.deepEqual(Object.keys(agentRun).filter((name) => Object.hasOwn(laying, name)), []);
  const laid: NodeJS.ProcessEnv = { ATOMAUT_HOST: "/laid/host.json", [TEST_HOST_LAID_ENV]: "/laid/host.json", ...agentRun };
  await preloadTestHost(laid);
  assert.deepEqual(Object.keys(agentRun).filter((name) => Object.hasOwn(laid, name)), []);
});

test("HEY-546: what `budget run` told its command is taken out as a host is laid, and kept for a process a test gives it to", async () => {
  const told = { ATOMAUT_BUDGET_RUN: "1:check:changed", ATOMAUT_BUDGET_JOBS: "8", ATOMAUT_BUDGET_CORES: "2", ATOMAUT_BUDGET_MEMORY: "1", ATOMAUT_BUDGET_SHARE: "{}", ATOMAUT_BUDGET_PID_NAMESPACE: "pid:[1]" };
  const laying: NodeJS.ProcessEnv = { ...told };
  layTestHost(laying, git)();
  assert.deepEqual(Object.keys(told).filter((name) => Object.hasOwn(laying, name)), []);
  const laid: NodeJS.ProcessEnv = { ATOMAUT_HOST: "/laid/host.json", [TEST_HOST_LAID_ENV]: "/laid/host.json", ...told };
  await preloadTestHost(laid);
  assert.deepEqual(Object.keys(told).filter((name) => laid[name] === undefined), []);
});

test("HEY-96: the laid host declares a state directory of the run's own, which is there until the host is removed", () => {
  const environment: NodeJS.ProcessEnv = {};
  const remove = layTestHost(environment, git);
  const stateDirectory = stateDirectoryOf(environment.ATOMAUT_HOST ?? "");
  const scratch = dirname(environment.ATOMAUT_HOME ?? "");
  assert.ok(stateDirectory.startsWith(`${scratch}${sep}`), `${stateDirectory} is inside the laid scratch directory ${scratch}`);
  assert.ok(existsSync(stateDirectory), "the declared directory is there, so no reader finds it missing");
  assert.notEqual(stateDirectory, join(homedir(), ".cache", "atomaut"), "it is not the live directory, though the temp directory itself may sit under it");
  remove();
  assert.equal(existsSync(stateDirectory), false);
});

test("code that drops ATOMAUT_HOST finds the laid host, not the one the machine's instance service names", () => {
  const machine = temporaryDirectory("test-host-unit-");
  write(join(machine, ".config", "systemd", "user", "atomaut-instance.service"), "[Service]\nEnvironment=\"ATOMAUT_HOST=/live/host.json\"\n");
  assert.equal(hostFilePath({}, machine), "/live/host.json", "the premise: with no variable, the unit names the live file");
  const environment: NodeJS.ProcessEnv = {};
  const remove = layTestHost(environment, git);
  assert.equal(hostFilePath({ ...environment, ATOMAUT_HOST: undefined }, machine), environment.ATOMAUT_HOST);
  remove();
});

test("a preload that finds the laid host named lays nothing, and still drops the ticket run's host", async () => {
  const environment: NodeJS.ProcessEnv = { ATOMAUT_HOST: "/laid/host.json", [TEST_HOST_LAID_ENV]: "/laid/host.json", ATOMAUT_TICKET_HOST: "/live/host.json" };
  await preloadTestHost(environment);
  assert.deepEqual(environment, { ATOMAUT_HOST: "/laid/host.json", [TEST_HOST_LAID_ENV]: "/laid/host.json" });
});

test("the sentinel watches the settings folder's project.json when a project names one, and the checkout's when it does not", async () => {
  const directory = temporaryDirectory("test-host-watch-");
  const settings = join(directory, "settings");
  const checkout = join(directory, "checkout");
  const inCheckout = join(directory, "only-checkout");
  for (const root of [settings, checkout, inCheckout]) write(declarationIn(root), "{}");
  const host = hostNaming(directory, [{ id: "a", checkout, settings }, { id: "b", checkout: inCheckout }]);
  const changed = await watchLiveHost({ ATOMAUT_HOST: host }, directory);
  assert.deepEqual(changed(), [], "nothing written, nothing named");
  write(declarationIn(checkout), "{\"not\":\"watched\"}");
  assert.deepEqual(changed(), [], "a project with `settings` is not read from its checkout");
  write(declarationIn(settings), "{\"a\":1}");
  write(declarationIn(inCheckout), "{\"b\":1}");
  assert.deepEqual(changed(), [declarationIn(settings), declarationIn(inCheckout)]);
});

test("the sentinel names a changed host file, a declaration that appears, one that goes, and one written through a symlink", async () => {
  const directory = temporaryDirectory("test-host-states-");
  const appears = join(directory, "appears");
  const goes = join(directory, "goes");
  const linked = join(directory, "linked");
  write(declarationIn(goes), "{}");
  const target = write(join(directory, "elsewhere", "project.json"), "{}");
  mkdirSync(dirname(declarationIn(linked)), { recursive: true });
  symlinkSync(target, declarationIn(linked));
  const host = hostNaming(directory, [appears, goes, linked].map((checkout) => ({ checkout })));
  const changed = await watchLiveHost({ ATOMAUT_HOST: host }, directory);
  write(declarationIn(appears), "{}");
  rmSync(declarationIn(goes));
  writeFileSync(target, "{\"rewritten\":true}");
  writeFileSync(host, "{}");
  assert.deepEqual(changed(), [host, declarationIn(appears), declarationIn(goes), declarationIn(linked)]);
});

test("a host file that cannot be read as one names no declaration to watch", async () => {
  const directory = temporaryDirectory("test-host-unreadable-");
  const host = write(join(directory, "host.json"), "not json");
  const changed = await watchLiveHost({ ATOMAUT_HOST: host }, directory);
  write(declarationIn(directory), "{}");
  assert.deepEqual(changed(), []);
});

test("the sentinel follows the ticket run's host, and the tool's fallback when ATOMAUT_HOST is unset, but never the host a run laid", async () => {
  const directory = temporaryDirectory("test-host-sources-");
  const ticket = hostNaming(join(directory, "ticket"), []);
  const fallback = hostNaming(join(directory, "home", ".atomaut"), []);
  const laid = hostNaming(join(directory, "laid"), []);
  const ofTicket = await watchLiveHost({ ATOMAUT_HOST: laid, [TEST_HOST_LAID_ENV]: laid, ATOMAUT_TICKET_HOST: ticket }, directory);
  const ofFallback = await watchLiveHost({}, join(directory, "home"));
  for (const host of [ticket, fallback, laid]) writeFileSync(host, "{}");
  assert.deepEqual(ofTicket(), [ticket]);
  assert.deepEqual(ofFallback(), [fallback]);
});

test("HEY-383: when a host:install unit names the fallback host file, the sentinel still follows <home>/host.json, which the launcher exports", async () => {
  const home = temporaryDirectory("test-host-units-");
  const own = hostNaming(join(home, ".atomaut"), []);
  const project = hostNaming(join(home, "project"), []);
  write(join(home, ".config", "systemd", "user", "acme-worktree-prune.service"), `[Service]\nEnvironment=ATOMAUT_HOST=${project}\n`);
  const changed = await watchLiveHost({}, home);
  for (const host of [own, project]) writeFileSync(host, "{}");
  assert.deepEqual(changed().toSorted(compareCodeUnits), [own, project].toSorted(compareCodeUnits));
});

test("HEY-505: the run is given a folder of suite slots of its own, whatever the caller named, so no test takes one of the host's", () => {
  const environment: NodeJS.ProcessEnv = { HOME: "/home/someone", ATOMAUT_SUITE_SLOT_DIR: "/tmp/agent-org-suite-slots-1000" };
  const remove = layTestHost(environment, git);
  const folder = environment.ATOMAUT_SUITE_SLOT_DIR;
  remove();
  const atomautHomeFolder = present(environment.ATOMAUT_HOME, "the ATOMAUT_HOME folder of the environment");
  assert.equal(folder, join(dirname(atomautHomeFolder), "slots"));
});
