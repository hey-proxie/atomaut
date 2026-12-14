/**
 * no-token: none -- runs rstest and `node --test` on canary files in a temporary directory, against a sentinel host there; nothing here reaches `gh` or `herdr`
 *
 * HEY-74: NO TEST RUN REACHES THE MACHINE'S LIVE HOST. A test run's shell may name one, and on 2026-12-13 a run overwrote the live `project.json`
 * through it. Each case here plants a SENTINEL host in that shell, runs a canary test under the real config's `globalSetup` and `setupFiles` (or the
 * `node --test` preload, or a project of `ui/`'s runner), and reads what the canary resolved and what the run said of the sentinel. The writer canaries are the control: a check that
 * never fires would pass every other case.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const CONFIG_PATH = join(REPO, "scripts", "rstest", "rstest.config.ts");
const config: { globalSetup: string[]; setupFiles: string[] } | undefined = existsSync(CONFIG_PATH) ? (await import(pathToFileURL(CONFIG_PATH).href)).default : undefined;
const skip = config === undefined ? "scripts/rstest/rstest.config.ts is not laid out beside this file (ci.yml's agentOrg job copies no scripts/)" : undefined;
const PRELOAD = pathToFileURL(join(REPO, "src", "test-host-setup.ts")).href;
const UI = join(REPO, "ui");
const UI_CONFIG_PATH = join(UI, "rstest.config.ts");
type UiProject = { name: string; globalSetup?: string[]; setupFiles?: string[] };
const uiProjects: UiProject[] | undefined = existsSync(UI_CONFIG_PATH) ? (await import(pathToFileURL(UI_CONFIG_PATH).href)).default.projects : undefined;
const skipUi = uiProjects === undefined ? "ui/rstest.config.ts is not laid out beside this file" : skip;

const scratch = mkdtempSync(join(tmpdir(), "real-host-guard-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/**
 * Prints where the three resolvers lead, to the file `HEY74_OUT` names: as the run stands, and as code that drops `AGENT_ORG_HOST` sees it (the
 * shell's `HOME` has an instance unit that names the sentinel).
 */
const RESOLVER = `const { writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { hostConfigPath } = await import(${JSON.stringify(join(REPO, "src/host-config.ts"))});
  const { resolveHomeProject } = await import(${JSON.stringify(join(REPO, "src/project-config.ts"))});
  const { hostFilePath } = await import(${JSON.stringify(join(REPO, "src/install/paths.ts"))});
  writeFileSync(process.env.HEY74_OUT, JSON.stringify({
    hosts: [hostConfigPath(), hostFilePath(), hostFilePath({ ...process.env, AGENT_ORG_HOST: undefined })],
    declaration: join(resolveHomeProject().settings, ".agent-org", "project.json"),
    ticketHost: process.env.AGENT_ORG_TICKET_HOST ?? null,
  }));`;

/** A leak past the override: it writes to the sentinel's own files, by paths handed to it. */
const WRITER = `const { writeFileSync } = await import("node:fs");
  writeFileSync(process.env.HEY74_SENTINEL_HOST, "{}");
  writeFileSync(process.env.HEY74_SENTINEL_DECLARATION, "{\\"written\\":\\"by a test\\"}");`;

/** A worker's shell that names the sentinel as this machine's host, in the case `label`'s own directory. */
function liveShell(label: string) {
  const dir = join(scratch, label);
  const temp = join(dir, "tmp");
  mkdirSync(temp, { recursive: true });
  writeFileSync(join(dir, "package.json"), "{\"type\":\"module\"}");
  const sentinel = plantSentinel(join(dir, "sentinel"));
  const machine = join(dir, "home");
  mkdirSync(join(machine, ".config", "systemd", "user"), { recursive: true });
  writeFileSync(join(machine, ".config", "systemd", "user", "agent-org-instance.service"), `Environment="AGENT_ORG_HOST=${sentinel.host}"\n`);
  const out = join(dir, "resolved.json");
  const env: NodeJS.ProcessEnv = {
    ...process.env, HOME: machine, TMPDIR: temp, A11Y_PRIVATE_TMP_BASE: join(dir, "base"), RSTEST_NO_AGENT: "1",
    AGENT_ORG_HOST: sentinel.host, AGENT_ORG_TICKET_HOST: sentinel.host, AGENT_ORG_HOME: sentinel.dir,
    HEY74_OUT: out, HEY74_SENTINEL_HOST: sentinel.host, HEY74_SENTINEL_DECLARATION: sentinel.declaration,
  };
  for (const name of ["A11Y_PRIVATE_TMP_RUN", "AGENT_ORG_TEST_HOST_LAID", "AGENT_ORG_TICKET", "NODE_TEST_CONTEXT"]) delete env[name];
  return { dir, temp, sentinel, out, env };
}

/** A host file and its project in `dir`, standing for the machine's live ones. */
function plantSentinel(dir: string) {
  const checkout = join(dir, "project");
  const host = join(dir, "host.json");
  const declaration = join(checkout, ".agent-org", "project.json");
  mkdirSync(dirname(declaration), { recursive: true });
  writeFileSync(host, JSON.stringify({ schema: 1, primary: "live", projects: [{ id: "live", checkout }] }));
  writeFileSync(declaration, "{\"live\":true}");
  const read = () => [readFileSync(host, "utf8"), readFileSync(declaration, "utf8")];
  return { dir, host, declaration, read, planted: read() };
}

type Shell = ReturnType<typeof liveShell>;

/** `body` as the one test of a run in `shell` under the real config's `globalSetup` and `setupFiles`. */
function underRstest(shell: Shell, body: string) {
  return canaryRun(shell, body, `include: ["*.fixture.test.ts"], globals: true, ${entriesUnder(REPO, config)}`);
}

/** `body` as the one test of a run in `shell` with one project that has the entries of `ui/`'s `project`. */
function underUiProject(shell: Shell, body: string, project: UiProject | undefined) {
  const only = `name: "canary", root: ${JSON.stringify(shell.dir)}, include: ["*.fixture.test.ts"], globals: true, ${entriesUnder(UI, project)}`;
  return canaryRun(shell, body, `projects: [{ ${only} }]`);
}

/** The `globalSetup` and `setupFiles` of `entries` as config text, their paths read from `base`. */
function entriesUnder(base: string, entries: { globalSetup?: string[]; setupFiles?: string[] } | undefined): string {
  const real = (paths: string[] = []) => JSON.stringify(paths.map((path) => resolve(base, path)));
  return `globalSetup: ${real(entries?.globalSetup)}, setupFiles: ${real(entries?.setupFiles)}`;
}

/** Run rstest in `shell` on a canary whose one test is `body`, under a config that holds `settings`. */
function canaryRun(shell: Shell, body: string, settings: string) {
  writeFileSync(join(shell.dir, "canary.fixture.test.ts"), `test("canary", async () => { ${body} });`);
  writeFileSync(join(shell.dir, "rstest.config.ts"), `export default { root: ${JSON.stringify(shell.dir)}, pool: { type: "forks" }, ${settings} };`);
  return run(shell, [rstestEntry(REPO), "run", "--config", join(shell.dir, "rstest.config.ts")]);
}

/** `body` as the one test of `node --import ./src/test-host-setup.ts --test <file>` in `shell`. */
function underNodeTest(shell: Shell, body: string) {
  const canary = join(shell.dir, "canary.test.ts");
  writeFileSync(canary, `import { test } from "node:test";\ntest("canary", async () => { ${body} });`);
  return run(shell, ["--import", PRELOAD, "--test", canary]);
}

/** Run node with `args` in the shell's `dir` and with its `env`. */
function run({ dir, env }: Shell, args: string[]) {
  const child = spawnSync(process.execPath, args, { cwd: dir, env, encoding: "utf8" });
  assert.equal(child.error, undefined, `the child run did not start: ${child.error?.message}`);
  return { status: child.status, output: `${child.stdout}${child.stderr}` };
}

/** The nearest `rstest` at or above `from`: CI may install it at a monorepo's root. */
function rstestEntry(from: string): string {
  const entry = join(from, "node_modules", "@rstest", "core", "bin", "rstest.js");
  if (existsSync(entry)) return entry;
  if (dirname(from) === from) throw new Error("no rstest above this repository");
  return rstestEntry(dirname(from));
}

/** The run in `shell` passed, and everything it resolved is its own fixture: `status` and `output` are the child's. */
function assertNeverReached(shell: Shell, { status, output }: { status: number | null; output: string }): void {
  assert.equal(status, 0, output);
  const resolved = JSON.parse(readFileSync(shell.out, "utf8")) as { hosts: string[]; declaration: string; ticketHost: string | null };
  for (const path of [...resolved.hosts, resolved.declaration]) {
    assert.ok(path.startsWith(`${shell.temp}${sep}`), `${path} is not under the run's own temp directory ${shell.temp}`);
  }
  assert.equal(resolved.ticketHost, null, "the ticket run's name for the live host is gone");
  assert.deepEqual(shell.sentinel.read(), shell.sentinel.planted);
  assert.deepEqual(readdirSync(shell.temp).filter((entry) => entry.startsWith("agent-org-test-host-")), [], "the fixture host is removed with the run");
}

/** The run failed and named both of the `sentinel`'s files: `status` and `output` are the child's. */
function assertCaught({ sentinel }: Shell, { status, output }: { status: number | null; output: string }): void {
  assert.notEqual(status, 0, output);
  for (const path of [sentinel.host, sentinel.declaration]) assert.ok(output.includes(`${path} changed while the tests ran`), `the run names ${path}:\n${output}`);
}

test("under rstest, a planted live host is never resolved: every host.json and project.json is the run's own fixture", { skip }, () => {
  const shell = liveShell("rstest-resolves");
  assertNeverReached(shell, underRstest(shell, RESOLVER));
});

test("under rstest, a run that changes the live host's files fails and names them", { skip }, () => {
  const shell = liveShell("rstest-writes");
  assertCaught(shell, underRstest(shell, WRITER));
});

test("under `node --test` with the preload, a planted live host is never resolved", () => {
  const shell = liveShell("node-resolves");
  assertNeverReached(shell, underNodeTest(shell, RESOLVER));
});

test("under `node --test` with the preload, a run that changes the live host's files fails and names them", () => {
  const shell = liveShell("node-writes");
  assertCaught(shell, underNodeTest(shell, WRITER));
});

test("every project of the UI's runner starts with the two entries the root suite runs", { skip: skipUi }, () => {
  const named = (uiProjects ?? []).map(({ name, globalSetup, setupFiles }) => [name, resolve(UI, globalSetup?.[0] ?? ""), resolve(UI, setupFiles?.[0] ?? "")]);
  const wanted = [join(REPO, "src", "test-host.ts"), join(REPO, "src", "test-host-setup.ts")];
  assert.deepEqual(named, ["components", "node", "pages"].map((name) => [name, ...wanted]));
});

test("under a project with the UI runner's entries, a planted live host is never resolved", { skip: skipUi }, () => {
  const shell = liveShell("ui-resolver");
  assertNeverReached(shell, underUiProject(shell, RESOLVER, uiProjects?.find(({ name }) => name === "node")));
});
