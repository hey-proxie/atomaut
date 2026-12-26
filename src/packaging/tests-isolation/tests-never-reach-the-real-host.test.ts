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
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { ChildRun } from "../../lib/stand-ins/canary-run-fixture.types.ts";
import type { ResolvedPaths, UiProject } from "./tests-never-reach-the-real-host.types.ts";
import { canaryUnderNodeTest, canaryUnderRootRunner, canaryUnderRstest, entriesUnder, NO_ROOT_CONFIG } from "../../lib/stand-ins/canary-run-fixture.ts";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const UI = join(REPO, "ui");
const UI_CONFIG_PATH = join(UI, "rstest.config.ts");
const uiModule = existsSync(UI_CONFIG_PATH) ? await import(pathToFileURL(UI_CONFIG_PATH).href) : undefined;
const uiProjects: UiProject[] | undefined = uiModule?.default.projects;
const skipUi = uiProjects === undefined ? "ui/rstest.config.ts is not laid out beside this file" : NO_ROOT_CONFIG;

const scratch = mkdtempSync(join(tmpdir(), "real-host-guard-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/**
 * Prints where the three resolvers lead, to the file `HEY74_OUT` names: as the run stands, and as code that drops `ATOMAUT_HOST` sees it (the
 * shell's `HOME` has an instance unit that names the sentinel).
 */
const RESOLVER = `const { writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { hostConfigPath } = await import(${JSON.stringify(join(REPO, "src/host/host-config.ts"))});
  const { resolveHomeProject } = await import(${JSON.stringify(join(REPO, "src/project/project-config.ts"))});
  const { hostFilePath } = await import(${JSON.stringify(join(REPO, "src/install/paths.ts"))});
  writeFileSync(process.env.HEY74_OUT, JSON.stringify({
    hosts: [hostConfigPath(), hostFilePath(), hostFilePath({ ...process.env, ATOMAUT_HOST: undefined })],
    declaration: join(resolveHomeProject().settings, ".agent-org", "project.json"),
    ticketHost: process.env.ATOMAUT_TICKET_HOST ?? null,
  }));`;

/** A leak past the override: it writes to the sentinel's own files, by paths handed to it. */
const WRITER = `const { writeFileSync } = await import("node:fs");
  writeFileSync(process.env.HEY74_SENTINEL_HOST, "{}");
  writeFileSync(process.env.HEY74_SENTINEL_DECLARATION, JSON.stringify({ written: "by a test" }));`;

/** A worker's shell that names the sentinel as this machine's host, in the case `label`'s own directory. */
function liveShell(label: string) {
  const directory = join(scratch, label);
  const temporary = join(directory, "tmp");
  mkdirSync(temporary, { recursive: true });
  writeFileSync(join(directory, "package.json"), "{\"type\":\"module\"}");
  const sentinel = plantSentinel(join(directory, "sentinel"));
  const machine = join(directory, "home");
  mkdirSync(join(machine, ".config", "systemd", "user"), { recursive: true });
  writeFileSync(join(machine, ".config", "systemd", "user", "atomaut-instance.service"), `Environment="ATOMAUT_HOST=${sentinel.host}"\n`);
  const out = join(directory, "resolved.json");
  const environment: NodeJS.ProcessEnv = {
    ...process.env, HOME: machine, TMPDIR: temporary, A11Y_PRIVATE_TMP_BASE: join(directory, "base"), RSTEST_NO_AGENT: "1",
    ATOMAUT_HOST: sentinel.host, ATOMAUT_TICKET_HOST: sentinel.host, ATOMAUT_HOME: sentinel.dir,
    HEY74_OUT: out, HEY74_SENTINEL_HOST: sentinel.host, HEY74_SENTINEL_DECLARATION: sentinel.declaration,
  };
  for (const name of ["A11Y_PRIVATE_TMP_RUN", "ATOMAUT_TEST_HOST_LAID", "ATOMAUT_TICKET", "NODE_TEST_CONTEXT"]) delete environment[name];
  return { dir: directory, temp: temporary, sentinel, out, env: environment };
}

/**
 * A host file and its project in `directory`, standing for the machine's live ones.
 * @param directory the folder the sentinel is planted in
 */
function plantSentinel(directory: string) {
  const checkout = join(directory, "project");
  const host = join(directory, "host.json");
  const declaration = join(checkout, ".agent-org", "project.json");
  mkdirSync(dirname(declaration), { recursive: true });
  writeFileSync(host, JSON.stringify({ schema: 1, primary: "live", projects: [{ id: "live", checkout }] }));
  writeFileSync(declaration, "{\"live\":true}");
  const read = () => [readFileSync(host, "utf8"), readFileSync(declaration, "utf8")];
  return { dir: directory, host, declaration, read, planted: read() };
}

type Shell = ReturnType<typeof liveShell>;

/** `body` as the one test of a run in `shell` with one project that has the entries of `ui/`'s `project`. */
function underUiProject(shell: Shell, body: string, project: UiProject | undefined) {
  const only = `name: "canary", root: ${JSON.stringify(shell.dir)}, include: ["*.fixture.test.ts"], globals: true, ${entriesUnder(UI, project)}`;
  return canaryUnderRstest(shell, body, `projects: [{ ${only} }]`);
}

/** The run in `shell` passed, and everything it resolved is its own fixture: `status` and `output` are the child's. */
function assertNeverReached(shell: Shell, { status, output }: ChildRun): void {
  assert.equal(status, 0, output);
  const resolved = JSON.parse(readFileSync(shell.out, "utf8")) as ResolvedPaths;
  for (const path of [...resolved.hosts, resolved.declaration]) {
    assert.ok(path.startsWith(`${shell.temp}${sep}`), `${path} is not under the run's own temp directory ${shell.temp}`);
  }
  assert.equal(resolved.ticketHost, null, "the ticket run's name for the live host is gone");
  assert.deepEqual(shell.sentinel.read(), shell.sentinel.planted);
  assert.deepEqual(readdirSync(shell.temp).filter((entry) => entry.startsWith("agent-org-test-host-")), [], "the fixture host is removed with the run");
}

/** The run failed and named both of the `sentinel`'s files: `status` and `output` are the child's. */
function assertCaught({ sentinel }: Shell, { status, output }: ChildRun): void {
  assert.notEqual(status, 0, output);
  for (const path of [sentinel.host, sentinel.declaration]) assert.ok(output.includes(`${path} changed while the tests ran`), `the run names ${path}:\n${output}`);
}

test("under rstest, a planted live host is never resolved: every host.json and project.json is the run's own fixture", { skip: NO_ROOT_CONFIG }, () => {
  const shell = liveShell("rstest-resolves");
  assertNeverReached(shell, canaryUnderRootRunner(shell, RESOLVER));
});

test("under rstest, a run that changes the live host's files fails and names them", { skip: NO_ROOT_CONFIG }, () => {
  const shell = liveShell("rstest-writes");
  assertCaught(shell, canaryUnderRootRunner(shell, WRITER));
});

test("under `node --test` with the preload, a planted live host is never resolved", () => {
  const shell = liveShell("node-resolves");
  assertNeverReached(shell, canaryUnderNodeTest(shell, RESOLVER));
});

test("under `node --test` with the preload, a run that changes the live host's files fails and names them", () => {
  const shell = liveShell("node-writes");
  assertCaught(shell, canaryUnderNodeTest(shell, WRITER));
});

test("every project of the UI's runner starts with the two entries the root suite runs", { skip: skipUi }, () => {
  const named = (uiProjects ?? []).map(({ name, globalSetup, setupFiles }) => [name, resolve(UI, globalSetup?.[0] ?? ""), resolve(UI, setupFiles?.[0] ?? "")]);
  const wanted = [join(REPO, "src", "test-host/test-host.ts"), join(REPO, "src", "test-host/test-host-setup.ts")];
  assert.deepEqual(named, ["components", "node", "pages"].map((name) => [name, ...wanted]));
});

test("under a project with the UI runner's entries, a planted live host is never resolved", { skip: skipUi }, () => {
  const shell = liveShell("ui-resolver");
  assertNeverReached(shell, underUiProject(shell, RESOLVER, uiProjects?.find(({ name }) => name === "node")));
});
