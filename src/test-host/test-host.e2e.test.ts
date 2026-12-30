/**
 * HEY-74: the fixture host as real git commits it, and as a process of its own reads it. The decisions are in `test-host.test.ts`.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { fixtureGit } from "../lib/git/git-fixture.ts";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { canaryUnderRstest, entriesUnder } from "../lib/stand-ins/canary-run-fixture.ts";
import { withEnvironment } from "../lib/stand-ins/environment-fixture.ts";
import { hostFileWithoutStateDirectory } from "../lib/stand-ins/undeclared-host-fixture.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { isRunRefused, markPathOf, SUMMARY_REPORT_ENV } from "./run-refusal.ts";
import { layFixtureProject, layTestHost } from "./test-host.ts";
import type { LaidHost, LaidProjects, ReviewerStateReport } from "./test-host.types.ts";
import { TEST_HOST_LAID_ENV } from "./test-host/run-variables.ts";
import { PROJECT_TREE_ENV } from "./test-host/test-host-project-tree.ts";

const TOOL_ROOT = fileURLToPath(new URL("../../", import.meta.url));

const stateDirectoryOf = (hostFile: string): string => (JSON.parse(readFileSync(hostFile, "utf8")) as Pick<LaidHost, "stateDir">).stateDir ?? "";

test("layFixtureProject's host file names the copy, which is a committed repository", () => {
  const into = join(temporaryDirectory("test-host-lay-"), "project");
  const hostFile = layFixtureProject(TOOL_ROOT, into);
  assert.equal(hostFile, join(into, ".agent-org", "host.json"));
  assert.equal(JSON.parse(readFileSync(hostFile, "utf8")).projects[0].checkout, into);
  assert.equal(readFileSync(hostFile, "utf8").includes("@@PROJECT@@"), false);
  assert.ok(existsSync(join(into, "package.json")));
  const log = spawnSync("git", ["log", "--format=%s"], { cwd: into, env: sandboxGitEnvironment(), encoding: "utf8" });
  assert.equal(log.stdout.trim(), "the fixture project");
});

test("HEY-96: under the preload the default reviewer state is the laid host's state directory, not the live one under HOME", () => {
  const home = temporaryDirectory("test-host-state-home-");
  const vocabulary = JSON.stringify(new URL("../work-gate/vocabulary.ts", import.meta.url).href);
  const reader = `const { REVIEWER_STATE_DIR } = await import(${vocabulary});
    const { homeHostConfig } = await import(${JSON.stringify(new URL("../host/host-config.ts", import.meta.url).href)});
    process.stdout.write(JSON.stringify({ reviewerState: REVIEWER_STATE_DIR, declared: homeHostConfig().stateDir }));`;
  const run = spawnSync(process.execPath, ["--import", "./src/test-host/test-host-setup.ts", "--input-type=module", "-e", reader], {
    cwd: TOOL_ROOT, env: { ...process.env, HOME: home, [TEST_HOST_LAID_ENV]: undefined }, encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr);
  const { reviewerState, declared } = JSON.parse(run.stdout) as ReviewerStateReport;
  assert.notEqual(reviewerState, join(home, ".local", "state", "atomaut"));
  assert.equal(reviewerState, declared);
  assert.ok(reviewerState.startsWith(`${tmpdir()}${sep}`), `${reviewerState} is under the temp directory`);
});

test("HEY-96: a host of a test's own, with no `stateDir`, resolves to the run's state directory on the run's HOME and to HOME on a made-up one", () => {
  const vocabulary = JSON.stringify(new URL("../work-gate/vocabulary.ts", import.meta.url).href);
  const reader = `process.stdout.write((await import(${vocabulary})).REVIEWER_STATE_DIR);`;
  const ownHost = hostFileWithoutStateDirectory();
  const reviewerStateWith = (environment: NodeJS.ProcessEnv): string => {
    const run = spawnSync(process.execPath, ["--input-type=module", "-e", reader], { env: { ...process.env, ...environment, ATOMAUT_HOST: ownHost }, encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    return run.stdout;
  };
  const madeUp = temporaryDirectory("test-host-made-up-home-");
  assert.equal(reviewerStateWith({}), stateDirectoryOf(process.env.ATOMAUT_HOST ?? ""));
  assert.equal(reviewerStateWith({ HOME: madeUp }), join(madeUp, ".local", "state", "atomaut"));
});

test("a machine that signs every commit, with a signer that fails, still lays the fixture", () => {
  const home = temporaryDirectory("test-host-signing-");
  write(join(home, ".gitconfig"), "[commit]\n\tgpgsign = true\n[gpg]\n\tprogram = false\n");
  withEnvironment({ HOME: home, XDG_CONFIG_HOME: join(home, "none") }, () => {
    const signed = spawnSync("git", ["config", "--get", "commit.gpgsign"], { cwd: home, env: sandboxGitEnvironment(), encoding: "utf8" });
    assert.equal(signed.stdout.trim(), "true", "the premise: git reads this machine's signing");
    const laid = layFixtureProject(TOOL_ROOT, join(home, "project"));
    assert.ok(existsSync(laid));
  });
});

test("the fixture's commit starts no detached `git maintenance`, which would write into a project its caller is removing", () => {
  const home = temporaryDirectory("test-host-maintenance-");
  const trace = join(home, "trace.jsonl");
  write(join(home, ".gitconfig"), `[trace2]\n\teventTarget = ${trace}\n`);
  withEnvironment({ HOME: home, XDG_CONFIG_HOME: join(home, "none") }, () => layFixtureProject(TOOL_ROOT, join(home, "project")));
  const started = readFileSync(trace, "utf8");
  assert.match(started, /"commit"/, "the control: the trace saw the fixture's commit");
  assert.doesNotMatch(started, /"maintenance"/);
});

test("layTestHost's host names a clone of the named checkout, beside the fixture it laid, and removes both", () => {
  const checkout = checkoutWithOneCommit();
  const environment: NodeJS.ProcessEnv = { [PROJECT_TREE_ENV]: relative(process.cwd(), checkout) };
  const remove = layTestHost(environment);
  const hostFile = environment.ATOMAUT_HOST ?? "";
  const scratch = dirname(dirname(dirname(hostFile)));
  const { primary, projects } = JSON.parse(readFileSync(hostFile, "utf8")) as LaidProjects;
  assert.deepEqual(projects, [{ id: primary, checkout: join(scratch, "project-tree") }], "only the checkout moved: the host file is still the fixture's");
  assert.equal(primary, "fixture");
  assertClonedHead(join(scratch, "project-tree"), checkout);
  assert.equal(environment[PROJECT_TREE_ENV], join(scratch, "project-tree"), "the run is told of the clone, not of the checkout");
  remove();
  assert.equal(existsSync(scratch), false);
});

test("a run that writes the live host fails and is marked for its own directory beside the report it was asked for, and a run that does not is not (HEY-461)", () => {
  const directory = temporaryDirectory("test-host-refused-");
  const host = write(join(directory, "live", "host.json"), "{}");
  const report = join(directory, "summary.json");
  const environment = { ...process.env, ATOMAUT_HOST: host, [TEST_HOST_LAID_ENV]: "", [SUMMARY_REPORT_ENV]: report, NODE_OPTIONS: "" };
  const settings = `include: ["*.fixture.test.ts"], globals: true, ${entriesUnder(TOOL_ROOT, { globalSetup: ["src/test-host/test-host.ts"] })}`;
  const run = (body: string) => canaryUnderRstest({ dir: directory, env: environment }, body, settings);
  const passed = run("");
  assert.equal(passed.status, 0, passed.output);
  assert.equal(existsSync(markPathOf(report)), false);
  const refused = run(`process.getBuiltinModule("node:fs").writeFileSync(${JSON.stringify(host)}, "written");`);
  assert.notEqual(refused.status, 0, refused.output);
  assert.equal(isRunRefused(report, directory), true, refused.output);
});

const headOf = (checkout: string) => fixtureGit(checkout, "rev-parse", "HEAD").trim();

/** A checkout with one committed file and one that is not committed. */
function checkoutWithOneCommit(): string {
  const checkout = join(temporaryDirectory("named-tree-"), "checkout");
  write(join(checkout, "committed.txt"), "first");
  fixtureGit(checkout, "init", "-q");
  fixtureGit(checkout, "add", "-A");
  fixtureGit(checkout, "commit", "-q", "-m", "first");
  write(join(checkout, "uncommitted.txt"), "not yet");
  return checkout;
}

/** Write `text` at `path`, making its directory, and return the path. */
function write(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

/** The `clone` holds the commit of `checkout`, detached, with no remote, and none of what was not committed. */
function assertClonedHead(clone: string, checkout: string): void {
  assert.equal(headOf(clone), headOf(checkout));
  assert.equal(fixtureGit(clone, "rev-parse", "--abbrev-ref", "HEAD").trim(), "HEAD", "detached");
  assert.equal(fixtureGit(clone, "remote").trim(), "", "nothing leads back to the source");
  assert.equal(readFileSync(join(clone, "committed.txt"), "utf8"), "first");
  assert.equal(existsSync(join(clone, "uncommitted.txt")), false);
}
