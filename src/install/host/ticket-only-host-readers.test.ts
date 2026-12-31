/**
 * HEY-149: A TICKET-ONLY HOST'S BLANK ROOT IS REFUSED, BY NAME, AND NEVER REACHES A PATH OR `gh`.
 *
 * Since HEY-101 a host file with a `tickets` block, no `primary` and no projects resolves the project root to `""` in every command. A path joined onto `""` is relative to the working
 * directory, and `gh --repo ""` is `gh` in the working directory, so a reader took the directory it was started in for the project. Each test here would fail on the code before the fix.
 *
 *  1. The real programs (`outside-trunk`, `primary:update`, a role-brief reader, the work gate) run on a ticket-only host: see the end-to-end file.
 *  2. Each chokepoint refuses `""` with `TicketOnlyHostRefusalError` and answers a named root as before.
 *  3. `blankRepositoryIn`, `realExec`, `gateRunner` and `runGhTogether` refuse a blank repository before a `gh` starts.
 */
import assert from "node:assert/strict";
import type { readFileSync } from "node:fs";
import { test } from "node:test";

import { gateRunner, runGhTogether } from "../../../plugins/github/rows/gate/gate-runner.ts";
import { decisionSwitchesPath } from "../../decision-provider/project-files.ts";
import { answeringProgramsSync } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { projectRepositoryOrRefuse, projectRootOrRefuse, settingsRootOf, TicketOnlyHostRefusalError } from "../../lib/state-files/settings-root.ts";
import { readTestsFirstFlag } from "../../merge-guard/safety-verdict.ts";
import { readMessagingConfig } from "../../messaging/config.ts";
import { trackerRepository } from "../../messaging/ledger/state.ts";
import type { ExecResult } from "../../plugins/manifest.ts";
import { blankRepositoryIn } from "../../plugins/programs/blank-repository.ts";
import { realExec, realExecAsync } from "../../plugins/programs/real-seams.ts";
import { readProjectDeclaration } from "../../project/project-config.ts";
import { homeRolesDirectory } from "../../project/project-roles.ts";
import { readSpecLintFlag } from "../../row-file/roadmap-and-milestone-checks/promotion-gate.ts";
import { readPrimaryDrift } from "../../update-primary/primary-drift.ts";
import { updatePrimary } from "../../update-primary/update-primary-program.ts";
import { freshDirectory, inProjectDirectory } from "./ticket-only-host-readers.test.support.ts";
import type { Run } from "./ticket-only-host-readers.types.ts";

function assertRefused(run: Run<unknown>, what: string | RegExp): void {
  assert.throws(run, (error: unknown) => error instanceof TicketOnlyHostRefusalError && (typeof what === "string" ? error.what.includes(what) : what.test(error.message)));
}

test("HEY-149: projectRootOrRefuse answers a named root unchanged and refuses a blank one, naming the host file, the ticket-only host and `primary`", () => {
  assert.equal(projectRootOrRefuse("/srv/project", "anything"), "/srv/project");
  assert.throws(() => projectRootOrRefuse("", "the thing", { ATOMAUT_HOST: "/h/host.json" }), (error: unknown) => error instanceof TicketOnlyHostRefusalError && error.name === "TicketOnlyHostRefusalError"
    && error.message.startsWith("/h/host.json: REFUSED: the thing needs a project, and this is a ticket-only host") && error.message.includes("`primary`"));
  assert.throws(() => projectRootOrRefuse("", "the thing", {}), /\$ATOMAUT_HOST: REFUSED/);
});

test("HEY-149: projectRepositoryOrRefuse refuses an unaimed call of a blank project repository, and nothing else", () => {
  assertRefused(() => projectRepositoryOrRefuse(undefined, ""), "gh");
  assert.doesNotThrow(() => projectRepositoryOrRefuse(undefined, "o/r"));
  assert.doesNotThrow(() => projectRepositoryOrRefuse("other/repo", ""));
});

test("HEY-149: settingsRootOf, decisionSwitchesPath, readProjectDeclaration and homeRolesDirectory refuse a blank root, and answer a named one as before", () => {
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

test("HEY-149: readMessagingConfig and trackerRepository refuse a blank root and read no file, though the working directory holds a project", () => {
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
    setGhVariables(path, ambientRepository);
    return run();
  } finally {
    setGhVariables(saved.path, saved.repo);
  }
}

/**
 * Sets `PATH` and `GH_REPO` in this process's environment.
 * @param path the value of `PATH`
 * @param repository the value of `GH_REPO`, or `undefined` for none
 */
function setGhVariables(path: string | undefined, repository: string | undefined): void {
  setVariable("PATH", path);
  setVariable("GH_REPO", repository);
}

/** Sets the environment variable `name` to `value` in this process, or removes it when `value` is `undefined`. */
function setVariable(name: string, value: string | undefined): void {
  if (value === undefined) Reflect.deleteProperty(process.env, name); else process.env[name] = value;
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
  const asked: string[] = [];
  const failing: StandIn = ({ file, args }) => (file === "gh" ? (asked.push(args.join(" ")), { status: 1 }) : undefined);
  answeringProgramsSync(failing, () => {
    const named: ExecResult = withGhEnvironment(freshDirectory("bin"), undefined, () => realExec("gh", ["issue", "list", "--repo", "o/r"]));
    assert.equal(named.status, 1);
    assert.deepEqual(asked, ["issue list --repo o/r"]);
    const ambient: ExecResult = withGhEnvironment(freshDirectory("bin"), "", () => realExec("gh", ["auth", "status"]));
    assert.equal(ambient.status, 1);
    assert.deepEqual(asked, ["issue list --repo o/r", "auth status"]);
  });
});

test("HEY-149: gateRunner and runGhTogether throw for a blank repository before deps.exec is called", () => {
  let calls = 0;
  const dependencies = { exec: (): ExecResult => { calls += 1; return { status: 0, stdout: "[]", stderr: "" }; }, log: () => {} };
  assert.throws(() => gateRunner(dependencies, { timeoutMs: 1000, capture: false })(["pr", "list"], ""), /REFUSED: GH_REPO is set to an empty repository/);
  assert.throws(() => runGhTogether(dependencies, { calls: [{ args: ["pr", "list"], repo: "o/r" }, { args: ["issue", "list"], repo: "" }], env: {}, callMs: 1000, graceMs: 1000, maxBuffer: 1024 }), /REFUSED/);
  assert.equal(calls, 0);
  assert.equal(gateRunner(dependencies, { timeoutMs: 1000, capture: false })(["pr", "list"], "o/r"), "[]");
  assert.equal(gateRunner(dependencies, { timeoutMs: 1000, capture: false })(["pr", "list"]), "[]");
  assert.equal(calls, 2);
});
