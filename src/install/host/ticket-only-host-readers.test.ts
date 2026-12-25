// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- each program runs as a child process on a temporary host file, a temporary HOME and a `gh` stand-in that only writes its arguments to a log; nothing reaches GitHub
/**
 * HEY-149: A TICKET-ONLY HOST'S BLANK ROOT IS REFUSED, BY NAME, AND NEVER REACHES A PATH OR `gh`.
 *
 * Since HEY-101 a host file with a `tickets` block, no `primary` and no projects resolves the project root to `""` in every command. A path joined onto `""` is relative to the working
 * directory, and `gh --repo ""` is `gh` in the working directory, so a reader took the directory it was started in for the project. Each test here would fail on the code before the fix.
 *
 *  1. The real programs (`outside-trunk`, `primary:update`, a role-brief reader, the work gate) run on a ticket-only host with a working directory that holds a project of its own.
 *  2. Each chokepoint refuses `""` with `TicketOnlyHostRefusal` and answers a named root as before.
 *  3. `blankRepositoryIn`, `realExec`, `gateRunner` and `runGhTogether` refuse a blank repository before a `gh` starts.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { withoutKeys } from "../../lib/without-keys.ts";
import { projectRepositoryOrRefuse, projectRootOrRefuse, settingsRootOf, TicketOnlyHostRefusal } from "../../lib/settings-root.ts";
import { decisionSwitchesPath } from "../../decisions/decision-provider.ts";
import { readProjectDeclaration } from "../../project/project-config.ts";
import { homeRolesDir as homeRolesDirectory } from "../../project/project-roles.ts";
import { readTestsFirstFlag } from "../../merge-guard/safety-verdict.ts";
import { readSpecLintFlag } from "../../row-file/roadmap-and-milestone-checks.ts";
import { readMessagingConfig } from "../../messaging/config.ts";
import { trackerRepo as trackerRepository } from "../../messaging/ledger/state.ts";
import { readPrimaryDrift, updatePrimary } from "../../update-primary.ts";
import { blankRepositoryIn } from "../../plugins/blank-repository.ts";
import { realExec, realExecAsync } from "../../plugins/real-seams.ts";
import type { ExecResult } from "../../plugins/manifest.ts";
import type { NamedDirectory, PathChoice, RecordingGh, Run } from "./ticket-only-host-readers.types.ts";
import { gateRunner, runGhTogether } from "../../../plugins/github/rows/gate/gate-runner.ts";

const OUTSIDE_TRUNK = fileURLToPath(new URL("../../outside/outside-trunk.ts", import.meta.url));
const UPDATE_PRIMARY = fileURLToPath(new URL("../../update-primary.ts", import.meta.url));
const WORK_GATE = fileURLToPath(new URL("../../work-gate.ts", import.meta.url));
const PROJECT_ROLES = fileURLToPath(new URL("../../project/project-roles.ts", import.meta.url));

const scratch = mkdtempSync(join(tmpdir(), "ticket-only-host-readers-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** A factory of new folders under `root`, each named after `name` and a number no earlier one had. */
function freshDirectories(root: string): NamedDirectory {
  let written = 0;
  return (name) => {
    const directory = join(root, `${name}-${written++}`);
    mkdirSync(directory, { recursive: true });
    return directory;
  };
}

const freshDirectory = freshDirectories(scratch);

const hostFile = (): string => {
  const path = join(freshDirectory("host"), "host.json");
  writeFileSync(path, JSON.stringify({ clones: {}, tickets: { port: 4899 } }));
  return path;
};

/** A directory holding a `gh` that writes its arguments to `gh.log` and fails: a `gh` that started leaves a line. */
function recordingGh(): RecordingGh {
  const bin = freshDirectory("bin");
  const log = join(bin, "gh.log");
  writeFileSync(join(bin, "gh"), `#!/bin/sh\necho "$*" >> "${log}"\nexit 1\n`);
  chmodSync(join(bin, "gh"), 0o755);
  return { bin, log };
}

function runOnTicketOnlyHost(arguments_: string[], { path = process.env.PATH }: PathChoice = {}) {
  const environment = { ...withoutKeys(process.env, "ATOMAUT_TICKET", "GH_REPO"), ATOMAUT_HOST: hostFile(), HOME: freshDirectory("home"), PATH: path };
  const result = spawnSync(process.execPath, arguments_, { encoding: "utf8", env: environment, cwd: projectDirectory(), stdio: ["ignore", "pipe", "pipe"], timeout: 120_000 });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** A working directory that is a project of its own: its switches turn `outside.trunk` on, and its declaration names a tracker. What a blank root would be read against. */
function projectDirectory(): string {
  const cwd = freshDirectory("cwd");
  mkdirSync(join(cwd, ".agent-org"));
  writeFileSync(join(cwd, ".agent-org", "decisions.json"), JSON.stringify({ "outside.trunk": true }));
  writeFileSync(join(cwd, ".agent-org", "project.json"), JSON.stringify({ schema: 1, tracker: [{ key: "", repo: "cwd-owner/cwd-repo" }], roles: { dir: ".agent-org/roles" } }));
  return cwd;
}

const REFUSAL = /REFUSED: .* needs a project, and this is a ticket-only host: its host file has a `tickets` block and names no `primary` and no projects/;

function assertRefused(run: Run<unknown>, what: string | RegExp): void {
  assert.throws(run, (error: unknown) => error instanceof TicketOnlyHostRefusal && (typeof what === "string" ? error.what.includes(what) : what.test(error.message)));
}

test("HEY-149: outside-trunk on a ticket-only host refuses by name, and does not read the working directory's switches", () => {
  const result = runOnTicketOnlyHost([OUTSIDE_TRUNK]);
  assert.notEqual(result.status, 0, result.stdout);
  assert.match(result.stderr, /TicketOnlyHostRefusal/);
  assert.match(result.stderr, REFUSAL);
  assert.doesNotMatch(result.stdout, /nothing ran/);
});

test("HEY-149: primary:update on a ticket-only host refuses by name and does not run git", () => {
  const result = runOnTicketOnlyHost([UPDATE_PRIMARY]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, REFUSAL);
  assert.doesNotMatch(result.stderr, /ENOENT/);
});

test("HEY-149: primary:update --drift on a ticket-only host says it asked nothing", () => {
  const result = runOnTicketOnlyHost([UPDATE_PRIMARY, "--drift"]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), JSON.stringify({ asked: false, drift: null }));
});

test("HEY-149: a role-brief reader on a ticket-only host names the ticket-only host and `primary`, not `/.agent-org/project.json`", () => {
  const result = runOnTicketOnlyHost(["--input-type=module", "-e", `import { homeRolesDir } from ${JSON.stringify(PROJECT_ROLES)}; homeRolesDir();`]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, REFUSAL);
  assert.match(result.stderr, /`primary`/);
  assert.doesNotMatch(result.stderr, /cannot be read/);
});

test("HEY-149: work:gate on a ticket-only host starts no gh, for the working directory's repository or any other", () => {
  const { bin, log } = recordingGh();
  const result = runOnTicketOnlyHost([WORK_GATE], { path: `${bin}:${process.env.PATH}` });
  assert.notEqual(result.status, 0, result.stdout);
  assert.equal(existsSync(log) ? readFileSync(log, "utf8") : "", "", "a gh started");
});

test("HEY-149: projectRootOrRefuse answers a named root unchanged and refuses a blank one, naming the host file, the ticket-only host and `primary`", () => {
  assert.equal(projectRootOrRefuse("/srv/project", "anything"), "/srv/project");
  assert.throws(() => projectRootOrRefuse("", "the thing", { ATOMAUT_HOST: "/h/host.json" }), (error: unknown) => error instanceof TicketOnlyHostRefusal && error.name === "TicketOnlyHostRefusal"
    && error.message.startsWith("/h/host.json: REFUSED: the thing needs a project, and this is a ticket-only host") && error.message.includes("`primary`"));
  assert.throws(() => projectRootOrRefuse("", "the thing", {}), /\$ATOMAUT_HOST: REFUSED/);
});

test("HEY-149: projectRepositoryOrRefuse refuses an unaimed call of a blank project repository, and nothing else", () => {
  assertRefused(() => projectRepositoryOrRefuse(undefined, ""), "gh");
  assert.doesNotThrow(() => projectRepositoryOrRefuse(undefined, "o/r"));
  assert.doesNotThrow(() => projectRepositoryOrRefuse("other/repo", ""));
});

test("HEY-149: settingsRootOf, decisionSwitchesPath, readProjectDeclaration and homeRolesDir refuse a blank root, and answer a named one as before", () => {
  assertRefused(() => settingsRootOf("", { env: {}, read: () => { throw new Error("read"); } }), "settings");
  assertRefused(() => decisionSwitchesPath(""), "decision switches");
  assertRefused(() => readProjectDeclaration(""), "project declaration");
  assertRefused(() => homeRolesDirectory(""), "role briefs");
  assertRefused(() => readTestsFirstFlag(""), "tests-first flag");
  assertRefused(() => readSpecLintFlag(""), "spec-lint flag");
  assert.equal(settingsRootOf("/srv/p", { env: {} }), "/srv/p");
  assert.equal(decisionSwitchesPath("/srv/p"), "/srv/p/.agent-org/decisions.json");
  assert.equal(readTestsFirstFlag("/srv/none"), false);
  assert.equal(readSpecLintFlag("/srv/none"), false);
  assert.throws(() => readProjectDeclaration("/srv/none"), /the declaration cannot be read/);
  assert.throws(() => homeRolesDirectory("/srv/none"), /the declaration cannot be read/);
});

/** Runs `run` with the working directory changed to a directory that is a project of its own, then puts it back. */
function inProjectDirectory<T>(run: Run<T>): T {
  const before = process.cwd();
  try {
    process.chdir(projectDirectory());
    return run();
  } finally {
    process.chdir(before);
  }
}

test("HEY-149: readMessagingConfig and trackerRepo refuse a blank root and read no file, though the working directory holds a project", () => {
  const reads: string[] = [];
  const read = ((path: string) => { reads.push(path); return "{}"; }) as unknown as typeof readFileSync;
  inProjectDirectory(() => {
    assertRefused(() => readMessagingConfig("", { read, env: {} }), "settings");
    assertRefused(() => trackerRepository(""), "settings");
  });
  assert.deepEqual(reads, []);
});

test("HEY-149: updatePrimary refuses a blank root before git, and readPrimaryDrift answers null and runs no git", () => {
  const asked: string[][] = [];
  const run = (arguments_: string[]): string => { asked.push(arguments_); return ""; };
  assertRefused(() => updatePrimary("", { run: run }), "primary:update");
  assert.equal(readPrimaryDrift("", run), null);
  assert.deepEqual(asked, []);
});

test("HEY-149: blankRepositoryIn answers a reason for each way a gh call is aimed at a blank repository, and null for a named one", () => {
  for (const arguments_ of [["issue", "list", "--repo", ""], ["pr", "list", "-R", ""], ["label", "create", "x", "--repo="], ["label", "create", "x", "-R="], ["api", "repos//pulls"]]) {
    assert.equal(typeof blankRepositoryIn(arguments_), "string", arguments_.join(" "));
  }
  assert.equal(typeof blankRepositoryIn(["issue", "list"], { GH_REPO: "" }), "string");
  assert.equal(blankRepositoryIn(["issue", "list", "--repo", "o/r"]), null);
  assert.equal(blankRepositoryIn(["api", "repos/o/r/pulls"]), null);
  assert.equal(blankRepositoryIn(["issue", "list"], { GH_REPO: "o/r" }), null);
  assert.equal(blankRepositoryIn(["issue", "list"], {}), null);
});

/**
 * Runs `run` with `PATH` and `GH_REPO` set in this process's environment, then puts both back.
 * @param path the value of `PATH`
 * @param ambientRepository the value of `GH_REPO`, or `undefined` for none
 * @param run what to run
 */
function withGhEnvironment<T>(path: string, ambientRepository: string | undefined, run: Run<T>): T {
  const saved = { path: process.env.PATH, repo: process.env.GH_REPO };
  try {
    setVariable("PATH", path), setVariable("GH_REPO", ambientRepository);
    return run();
  } finally {
    setVariable("PATH", saved.path), setVariable("GH_REPO", saved.repo);
  }
}

/** Sets the environment variable `name` to `value` in this process, or removes it when `value` is `undefined`. */
function setVariable(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name]; else process.env[name] = value;
}

test("HEY-149: realExec throws the refusal for a blank repository before gh starts, with no gh on PATH", () => {
  withGhEnvironment(freshDirectory("empty-path"), undefined, () => {
    assert.throws(() => realExec("gh", ["issue", "list", "--repo", ""]), (error: unknown) => Error.isError(error) && /REFUSED: .*names an empty repository/.test(error.message) && !/ENOENT/.test(error.message));
    assert.throws(() => realExec("gh", ["issue", "list"], { env: { GH_REPO: "" } }), /GH_REPO is set to an empty repository/);
  });
});

test("HEY-149: realExecAsync rejects with the refusal for a blank repository before gh starts", async () => {
  const rejection = withGhEnvironment(freshDirectory("empty-path"), undefined, () => assert.rejects(realExecAsync("gh", ["api", "repos//pulls"]), /REFUSED: .*empty repository/));
  await rejection;
});

test("HEY-149: realExec runs a gh that names a repository, and an ambient blank GH_REPO is gh's unset, not a refusal", () => {
  const { bin, log } = recordingGh();
  const named: ExecResult = withGhEnvironment(bin, undefined, () => realExec("gh", ["issue", "list", "--repo", "o/r"]));
  assert.equal(named.status, 1);
  assert.equal(readFileSync(log, "utf8"), "issue list --repo o/r\n");
  const ambient: ExecResult = withGhEnvironment(bin, "", () => realExec("gh", ["auth", "status"]));
  assert.equal(ambient.status, 1);
  assert.equal(readFileSync(log, "utf8"), "issue list --repo o/r\nauth status\n");
});

test("HEY-149: gateRunner and runGhTogether throw for a blank repository before deps.exec is called", () => {
  let calls = 0;
  const dependencies = { exec: (): ExecResult => { calls += 1; return { status: 0, stdout: "[]", stderr: "", signal: null }; }, log: () => {} };
  assert.throws(() => gateRunner(dependencies, { timeoutMs: 1000, capture: false })(["pr", "list"], ""), /REFUSED: GH_REPO is set to an empty repository/);
  assert.throws(() => runGhTogether(dependencies, { calls: [{ args: ["pr", "list"], repo: "o/r" }, { args: ["issue", "list"], repo: "" }], env: {}, callMs: 1000, graceMs: 1000, maxBuffer: 1024 }), /REFUSED/);
  assert.equal(calls, 0);
  assert.equal(gateRunner(dependencies, { timeoutMs: 1000, capture: false })(["pr", "list"], "o/r"), "[]");
  assert.equal(gateRunner(dependencies, { timeoutMs: 1000, capture: false })(["pr", "list"]), "[]");
  assert.equal(calls, 2);
});
