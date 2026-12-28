/**
 * A11-516, HEY-355: whether the board's version holds a merge. Over the in-memory git (`claim-git-history.e2e.test.ts` holds it to real git);
 * `running.e2e.test.ts` asks real git with the module's own seam.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { memoryClaimGit } from "../../row-claim/claim-git-memory.test.support.ts";
import { commitsHeld as heldBy, fixRunning as runningBy, pullOf } from "./running.ts";
import type { ExitError, Git, GitAnswer } from "./running.types.ts";

const memory = memoryClaimGit();
const git = (cwd: string, ...commandArguments: string[]): string => memory.git(cwd, ...commandArguments).trim();
/**
 * The in-memory git as the module's seam. An error with no exit status is the stand-in's own refusal, and is not an answer.
 * @param cwd the folder git runs in
 * @param commandArguments the arguments to git
 */
const inMemory: Git = async (cwd, commandArguments) => {
  try {
    return { status: 0, stdout: memory.git(cwd, ...commandArguments) };
  } catch (error) {
    return exitOf(error);
  }
};
function exitOf(error: unknown): GitAnswer {
  const { status } = error as ExitError;
  if (status === undefined) throw error;
  return { status, stdout: "" };
}
const fixRunning = (url: string, asked: Parameters<typeof runningBy>[1], seams: Parameters<typeof runningBy>[2] = {}) => runningBy(url, asked, { git: inMemory, ...seams });
const commitsHeld = (commits: string[], seams: Parameters<typeof heldBy>[1] = {}) => heldBy(commits, { git: inMemory, ...seams });
/** A remote-less copy: git's config names no origin, so the answer is unknown. */
const noRemote: Git = async () => ({ status: 1, stdout: "" });
/**
 * A git whose `config` names the agent-org repository, and which answers nothing else.
 * @param _cwd the folder git runs in
 * @param commandArguments the arguments to git
 */
const failed: Git = async (_cwd, commandArguments) => (commandArguments[0] === "config" ? { status: 0, stdout: "https://github.com/a11ign/agent-org\n" } : { status: null, stdout: "" });
/**
 * A git that cannot run the given command, and answers the others as a clean run.
 * @param command the git command that cannot run
 */
const diesAt = (command: string): Git => async (_cwd, commandArguments) => ({ status: commandArguments[0] === command ? null : 0, stdout: "" });
const pull = (n: number): string => `https://github.com/a11ign/agent-org/pull/${n}`;

/** A tool install whose mirror has `v0.372.2` without #2145's merge, and `v0.372.3` with it; and a `main-<sha>` folder at the merge. */
function install() {
  const work = temporaryDirectory("running-work-");
  memory.clone(work, {});
  const commit = (message: string): string => {
    writeFileSync(join(work, "file"), message);
    git(work, "add", "-A");
    git(work, "commit", "--quiet", "-m", message);
    return git(work, "rev-parse", "HEAD");
  };
  const first = commit("Merge pull request #2144 from a11ign/admin/a11-509");
  git(work, "tag", "v0.372.2");
  const merge = commit("Merge pull request #2145 from a11ign/admin/a11-510\n\nfix(ticket-mode): a Waiting holder");
  commit("chore(release): v0.372.3");
  git(work, "tag", "v0.372.3");
  const tool = temporaryDirectory("running-tool-");
  memory.mirror(work, join(tool, "repo.git"), "https://github.com/a11ign/agent-org.git");
  const folder = (name: string): string => {
    const path = join(tool, "versions", name);
    mkdirSync(path, { recursive: true });
    return path;
  };
  return { folder, first, merge, work };
}

const merged = (commit?: string) => ({ key: "A11-510", commit });

test("A11-516: a release folder contains a pull request whose merge is in its history, and not one merged after it", async () => {
  const { folder, first, merge } = install();
  assert.equal(await fixRunning(pull(2145), merged(merge), { toolRoot: folder("v0.372.3") }), "running");
  assert.equal(await fixRunning(pull(2145), merged(merge), { toolRoot: folder("v0.372.2") }), "not-running", "the board on v0.372.2 does not run #2145");
  assert.equal(await fixRunning(pull(2144), merged(first), { toolRoot: folder("v0.372.2") }), "running");
});

test("A11-516: a main folder is its commit, and a checkout install is its own HEAD, whatever its remote's host is called", async () => {
  const { folder, merge, work } = install();
  const mainFolder = folder(`main-${merge.slice(0, 7)}`);
  assert.equal(await fixRunning(pull(2145), merged(merge), { toolRoot: mainFolder }), "running");
  git(work, "remote", "add", "origin", "git@github-work:a11ign/agent-org.git");
  assert.equal(await fixRunning(pull(2145), merged(merge), { toolRoot: work }), "running");
  git(work, "checkout", "--quiet", "v0.372.2");
  assert.equal(await fixRunning(pull(2145), merged(merge), { toolRoot: work }), "not-running");
});

test("A11-516: a pull request of another repository is elsewhere, and one in a differently cased address of the tool's is not", async () => {
  const { folder, merge } = install();
  assert.equal(await fixRunning("https://github.com/a11ign/plugin/pull/2145", merged(merge), { toolRoot: folder("v0.372.3") }), "elsewhere");
  assert.equal(await fixRunning("https://github.com/A11ign/Agent-Org/pull/2145", merged(merge), { toolRoot: folder("v0.372.3") }), "running");
});

test("A11-516: what git cannot answer is unknown, with its reason, and never running or not running", async () => {
  const { folder, merge } = install();
  const unreadable = folder("v9.9.9");
  assert.deepEqual(await fixRunning(pull(2145), merged(merge), { toolRoot: unreadable }), { unknown: `git cannot read the history of v9.9.9 in ${join(unreadable, "..", "..", "repo.git")}, and no acceptance file names A11-510` }, "a version the mirror has no tag for");
  assert.deepEqual(await fixRunning("https://linear.app/a11ign/review/x", merged(merge), { toolRoot: folder("v0.372.3") }), { unknown: "https://linear.app/a11ign/review/x is not a GitHub pull request's address" });
  assert.deepEqual(await fixRunning(pull(2145), merged(merge), { toolRoot: folder("scratch") }), { unknown: `${folder("scratch")} is neither a release nor a main folder` });
  assert.deepEqual(await fixRunning(pull(2145), merged(merge), { toolRoot: "/nowhere/versions/v0.372.3", git: noRemote }), { unknown: "/nowhere/repo.git names no repository it is a copy of" });
  assert.equal(typeof (await fixRunning(pull(2145), merged(merge), { toolRoot: "/nowhere/versions/v0.372.3", git: failed })), "object", "git that did not run is unknown");
});

test("HEY-355: with no merge commit, an older merge of the same number proves nothing, and the acceptance file's answer stands", async () => {
  const { folder } = install();
  const toolRoot = folder("v0.372.3");
  assert.deepEqual(await fixRunning(pull(2144), merged(), { toolRoot }), { unknown: "no merge commit is on the run log, and no acceptance file names A11-510" });
  mkdirSync(join(toolRoot, ".acceptance"));
  writeFileSync(join(toolRoot, ".acceptance", "a11-510-x.md"), "x");
  assert.equal(await fixRunning(pull(2144), merged(), { toolRoot }), "running");
});

test("HEY-355: an unreadable history keeps the acceptance file's answer", async () => {
  const { folder, merge } = install();
  const toolRoot = folder("v9.9.9");
  mkdirSync(join(toolRoot, ".acceptance"));
  writeFileSync(join(toolRoot, ".acceptance", "a11-510-x.md"), "x");
  assert.equal(await fixRunning(pull(2145), merged(merge), { toolRoot }), "running");
});

test("A11-516: an address names its repository and number, and anything else names none", () => {
  assert.deepEqual(pullOf("https://github.com/a11ign/agent-org/pull/2145"), { repo: "a11ign/agent-org", number: 2145 });
  assert.deepEqual(pullOf("https://github.com/a11ign/agent-org/pull/2145/files#diff-1"), { repo: "a11ign/agent-org", number: 2145 }, "an address of one of its pages names it too");
  assert.equal(pullOf("https://github.com/a11ign/agent-org/issues/2145"), null);
  assert.equal(pullOf("https://github.com/a11ign/agent-org/pull/2145x"), null);
});

test("HEY-355: a release folder, a main folder and a checkout install each say which commits their history holds", async () => {
  const { folder, merge, work } = install();
  const later = git(work, "rev-parse", "HEAD");
  const unknown = "0".repeat(40);
  const heldIn = async (toolRoot: string) => commitsHeld([merge, later, unknown, "--all"], { toolRoot });
  assert.deepEqual(await heldIn(folder("v0.372.3")), { held: new Set([merge, later]) });
  assert.deepEqual(await heldIn(folder("v0.372.2")), { held: new Set() });
  const mainHeld = await heldIn(folder(`main-${merge.slice(0, 7)}`));
  assert.deepEqual(mainHeld, { held: new Set([merge]) });
  assert.deepEqual(await heldIn(work), { held: new Set([merge, later]) });
  git(work, "checkout", "--quiet", "v0.372.2");
  assert.deepEqual(await heldIn(work), { held: new Set() });
});

test("HEY-355: a history git cannot read is unknown, with its reason, and never an empty answer", async () => {
  const { folder, merge } = install();
  assert.deepEqual(await commitsHeld([merge], { toolRoot: folder("v9.9.9") }), { unknown: `git cannot read the history of v9.9.9 in ${join(folder("v9.9.9"), "..", "..", "repo.git")}` });
  assert.deepEqual(await commitsHeld([merge], { toolRoot: folder("scratch") }), { unknown: `${folder("scratch")} is neither a release nor a main folder` });
  for (const command of ["rev-parse", "cat-file", "merge-base"]) {
    assert.equal("unknown" in (await commitsHeld([merge], { toolRoot: "/nowhere/versions/v0.372.3", git: diesAt(command) })), true, `${command} that did not run`);
  }
});

test("HEY-355: after one git call that did not run, no further commit is asked about", async () => {
  const asked: string[] = [];
  const hung: Git = async (_cwd, commandArguments) => {
    asked.push(commandArguments[0]!);
    return { status: commandArguments[0] === "cat-file" ? null : 0, stdout: "" };
  };
  await commitsHeld(["a".repeat(40), "b".repeat(40)], { toolRoot: "/nowhere/versions/v0.372.3", git: hung });
  assert.deepEqual(asked, ["rev-parse", "cat-file"]);
});

test("HEY-355: with its merge commit known, a pull request is not running because an older merge in the history has its number", async () => {
  const { folder, merge, work } = install();
  const toolRoot = folder("v0.372.2");
  assert.equal(await fixRunning(pull(2144), merged(merge), { toolRoot }), "not-running", "v0.372.2 holds a merge numbered #2144, not this pull request's commit");
  git(work, "remote", "add", "origin", "https://github.com/a11ign/agent-org.git");
  const unknownMerge = merged("0".repeat(40));
  assert.equal(await fixRunning(pull(2144), unknownMerge, { toolRoot: work }), "not-running");
});
