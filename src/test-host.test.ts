/**
 * no-token: none -- reads and writes temporary directories and runs `git` in them; nothing here reaches `gh` or `herdr`
 *
 * HEY-74: the fixture host a test run is given, and the sentinel that watches the live one.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { hostFilePath } from "./install/paths.ts";
import { withEnv } from "./lib/env-fixture.ts";
import { sandboxGitEnv } from "./lib/git-env.ts";
import { tmpDir } from "./lib/tmp-fixture.ts";
import { hostFileWithoutStateDir } from "./lib/undeclared-host-fixture.ts";
import { layFixtureProject, layTestHost, preloadTestHost, TEST_HOST_LAID_ENV, watchLiveHost } from "./test-host.ts";
import { TICKET_ENV } from "./ticket-mode/worktree-command.ts";

const TOOL_ROOT = fileURLToPath(new URL("../", import.meta.url));

const declarationIn = (root: string) => join(root, ".agent-org", "project.json");

const stateDirOf = (hostFile: string): string => (JSON.parse(readFileSync(hostFile, "utf8")) as { stateDir?: string }).stateDir ?? "";

/** A host file in `dir` naming `projects`, standing in for a machine's live one. */
const hostNaming = (dir: string, projects: unknown) => write(join(dir, "host.json"), JSON.stringify({ projects }));

/** Write `text` at `path`, making its directory, and return the path. */
function write(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

test("layFixtureProject's host file names the copy, which is a committed repository", () => {
  const into = join(tmpDir("test-host-lay-"), "project");
  const hostFile = layFixtureProject(TOOL_ROOT, into);
  assert.equal(hostFile, join(into, ".agent-org", "host.json"));
  assert.equal(JSON.parse(readFileSync(hostFile, "utf8")).projects[0].checkout, into);
  assert.equal(readFileSync(hostFile, "utf8").includes("@@PROJECT@@"), false);
  assert.ok(existsSync(join(into, "package.json")));
  const log = spawnSync("git", ["log", "--format=%s"], { cwd: into, env: sandboxGitEnv(), encoding: "utf8" });
  assert.equal(log.stdout.trim(), "the fixture project");
});

test("layTestHost points the environment at a fixture under the temp directory and away from the live host, and removes it", () => {
  const env: NodeJS.ProcessEnv = { AGENT_ORG_HOST: "/live/host.json", AGENT_ORG_HOME: "/live", [TICKET_ENV.host]: "/live/host.json" };
  const remove = layTestHost(env);
  const hostFile = env.AGENT_ORG_HOST ?? "";
  assert.notEqual(hostFile, "/live/host.json");
  assert.ok(existsSync(hostFile), "the variable names a host file that is there");
  assert.equal(env[TEST_HOST_LAID_ENV], hostFile);
  assert.equal(env.AGENT_ORG_UNDER_TEST, "1");
  assert.equal(TICKET_ENV.host in env, false, "the name a ticket run is given its live host by is gone");
  const home = env.AGENT_ORG_HOME ?? "";
  assert.ok(existsSync(home) && !existsSync(join(home, "host.json")), "the home is the run's own directory, not the live one");
  remove();
  assert.equal(existsSync(hostFile) || existsSync(home), false);
});

test("HEY-96: the laid host declares a state directory of the run's own, which is there until the host is removed", () => {
  const env: NodeJS.ProcessEnv = {};
  const remove = layTestHost(env);
  const stateDir = stateDirOf(env.AGENT_ORG_HOST ?? "");
  const scratch = dirname(env.AGENT_ORG_HOME ?? "");
  assert.ok(stateDir.startsWith(`${scratch}${sep}`), `${stateDir} is inside the laid scratch directory ${scratch}`);
  assert.ok(existsSync(stateDir), "the declared directory is there, so no reader finds it missing");
  assert.notEqual(stateDir, join(homedir(), ".cache", "a11ign"), "it is not the live directory, though the temp directory itself may sit under it");
  remove();
  assert.equal(existsSync(stateDir), false);
});

test("HEY-96: under the preload the default reviewer state is the laid host's state directory, not the live one under HOME", () => {
  const home = tmpDir("test-host-state-home-");
  const vocabulary = JSON.stringify(new URL("./work-gate/vocabulary.ts", import.meta.url).href);
  const reader = `const { REVIEWER_STATE_DIR } = await import(${vocabulary});
    const { homeHostConfig } = await import(${JSON.stringify(new URL("./host-config.ts", import.meta.url).href)});
    process.stdout.write(JSON.stringify({ reviewerState: REVIEWER_STATE_DIR, declared: homeHostConfig().stateDir }));`;
  const run = spawnSync(process.execPath, ["--import", "./src/test-host-setup.ts", "--input-type=module", "-e", reader], {
    cwd: TOOL_ROOT, env: { ...process.env, HOME: home, [TEST_HOST_LAID_ENV]: undefined }, encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr);
  const { reviewerState, declared } = JSON.parse(run.stdout) as { reviewerState: string; declared?: string };
  assert.notEqual(reviewerState, join(home, ".cache", "a11ign"));
  assert.equal(reviewerState, declared);
  assert.ok(reviewerState.startsWith(`${tmpdir()}${sep}`), `${reviewerState} is under the temp directory`);
});

test("HEY-96: a host of a test's own, with no `stateDir`, resolves to the run's state directory on the machine's HOME and to HOME on a made-up one", () => {
  const vocabulary = JSON.stringify(new URL("./work-gate/vocabulary.ts", import.meta.url).href);
  const reader = `process.stdout.write((await import(${vocabulary})).REVIEWER_STATE_DIR);`;
  const ownHost = hostFileWithoutStateDir();
  const reviewerStateWith = (env: NodeJS.ProcessEnv): string => {
    const run = spawnSync(process.execPath, ["--input-type=module", "-e", reader], { env: { ...process.env, ...env, AGENT_ORG_HOST: ownHost }, encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    return run.stdout;
  };
  const madeUp = tmpDir("test-host-made-up-home-");
  assert.equal(reviewerStateWith({}), stateDirOf(process.env.AGENT_ORG_HOST ?? ""));
  assert.equal(reviewerStateWith({ HOME: madeUp }), join(madeUp, ".cache", "a11ign"));
});

test("code that drops AGENT_ORG_HOST finds the laid host, not the one the machine's instance service names", () => {
  const machine = tmpDir("test-host-unit-");
  write(join(machine, ".config", "systemd", "user", "agent-org-instance.service"), "[Service]\nEnvironment=\"AGENT_ORG_HOST=/live/host.json\"\n");
  assert.equal(hostFilePath({}, machine), "/live/host.json", "the premise: with no variable, the unit names the live file");
  const env: NodeJS.ProcessEnv = {};
  const remove = layTestHost(env);
  assert.equal(hostFilePath({ ...env, AGENT_ORG_HOST: undefined }, machine), env.AGENT_ORG_HOST);
  remove();
});

test("a machine that signs every commit, with a signer that fails, still lays the fixture", () => {
  const home = tmpDir("test-host-signing-");
  write(join(home, ".gitconfig"), "[commit]\n\tgpgsign = true\n[gpg]\n\tprogram = false\n");
  withEnv({ HOME: home, XDG_CONFIG_HOME: join(home, "none") }, () => {
    const signed = spawnSync("git", ["config", "--get", "commit.gpgsign"], { cwd: home, env: sandboxGitEnv(), encoding: "utf8" });
    assert.equal(signed.stdout.trim(), "true", "the premise: git reads this machine's signing");
    assert.ok(existsSync(layFixtureProject(TOOL_ROOT, join(home, "project"))));
  });
});

test("a preload that finds the laid host named lays nothing, and still drops the ticket run's host", async () => {
  const env: NodeJS.ProcessEnv = { AGENT_ORG_HOST: "/laid/host.json", [TEST_HOST_LAID_ENV]: "/laid/host.json", AGENT_ORG_TICKET_HOST: "/live/host.json" };
  await preloadTestHost(env);
  assert.deepEqual(env, { AGENT_ORG_HOST: "/laid/host.json", [TEST_HOST_LAID_ENV]: "/laid/host.json" });
});

test("the sentinel watches the settings folder's project.json when a project names one, and the checkout's when it does not", async () => {
  const dir = tmpDir("test-host-watch-");
  const settings = join(dir, "settings");
  const checkout = join(dir, "checkout");
  const inCheckout = join(dir, "only-checkout");
  for (const root of [settings, checkout, inCheckout]) write(declarationIn(root), "{}");
  const host = hostNaming(dir, [{ id: "a", checkout, settings }, { id: "b", checkout: inCheckout }]);
  const changed = await watchLiveHost({ AGENT_ORG_HOST: host }, dir);
  assert.deepEqual(changed(), [], "nothing written, nothing named");
  write(declarationIn(checkout), "{\"not\":\"watched\"}");
  assert.deepEqual(changed(), [], "a project with `settings` is not read from its checkout");
  write(declarationIn(settings), "{\"a\":1}");
  write(declarationIn(inCheckout), "{\"b\":1}");
  assert.deepEqual(changed(), [declarationIn(settings), declarationIn(inCheckout)]);
});

test("the sentinel names a changed host file, a declaration that appears, one that goes, and one written through a symlink", async () => {
  const dir = tmpDir("test-host-states-");
  const appears = join(dir, "appears");
  const goes = join(dir, "goes");
  const linked = join(dir, "linked");
  write(declarationIn(goes), "{}");
  const target = write(join(dir, "elsewhere", "project.json"), "{}");
  mkdirSync(dirname(declarationIn(linked)), { recursive: true });
  symlinkSync(target, declarationIn(linked));
  const host = hostNaming(dir, [appears, goes, linked].map((checkout) => ({ checkout })));
  const changed = await watchLiveHost({ AGENT_ORG_HOST: host }, dir);
  write(declarationIn(appears), "{}");
  rmSync(declarationIn(goes));
  writeFileSync(target, "{\"rewritten\":true}");
  writeFileSync(host, "{}");
  assert.deepEqual(changed(), [host, declarationIn(appears), declarationIn(goes), declarationIn(linked)]);
});

test("a host file that cannot be read as one names no declaration to watch", async () => {
  const dir = tmpDir("test-host-unreadable-");
  const host = write(join(dir, "host.json"), "not json");
  const changed = await watchLiveHost({ AGENT_ORG_HOST: host }, dir);
  write(declarationIn(dir), "{}");
  assert.deepEqual(changed(), []);
});

test("the sentinel follows the ticket run's host, and the tool's fallback when AGENT_ORG_HOST is unset, but never the host a run laid", async () => {
  const dir = tmpDir("test-host-sources-");
  const ticket = hostNaming(join(dir, "ticket"), []);
  const fallback = hostNaming(join(dir, "home", ".agent-org"), []);
  const laid = hostNaming(join(dir, "laid"), []);
  const ofTicket = await watchLiveHost({ AGENT_ORG_HOST: laid, [TEST_HOST_LAID_ENV]: laid, AGENT_ORG_TICKET_HOST: ticket }, dir);
  const ofFallback = await watchLiveHost({}, join(dir, "home"));
  for (const host of [ticket, fallback, laid]) writeFileSync(host, "{}");
  assert.deepEqual(ofTicket(), [ticket]);
  assert.deepEqual(ofFallback(), [fallback]);
});
