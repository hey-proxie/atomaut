/**
 * #3363 (1): a `git` read that names no checkout asks whichever repository the process is in, run against real repositories; and the contract of the
 * stand-in git that `git-reads-name-their-checkout.test.ts` reads a base through.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { copiedRepository } from "../../lib/test-runs/copied-repository-fixture.ts";
import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { gatherChanges } from "../../failures/hand-fix-ledger.ts";
import { REPO } from "../../project/project-identity.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { SeededRepository, WorkBody } from "./git-reads-name-their-checkout.e2e.types.ts";

afterEach(() => forgetActivation());

const DAY_MS = 86_400_000;
const REPO_URL = `https://github.com/${REPO}.git`;
const TOOL_URL = "https://github.com/a11ign/agent-org.git";

/** The tool's repository and the project's, built once: each with its `origin`, one commit, and `origin/main` at it. */
const repositories = copiedRepository("git-reads-name-", (root) => ({
  tool: seedRepository(join(root, "tool"), TOOL_URL, "only the tool has this (#11)"),
  project: seedRepository(join(root, "project"), REPO_URL, "only the project has this (#22)"),
}));

/** A repository at `directory` with `origin` set to `url`, a commit whose subject is `subject`, and `origin/main` at it. */
function seedRepository(directory: string, url: string, subject: string): SeededRepository {
  mkdirSync(directory);
  fixtureGit(directory, "init", "-q", "-b", "main");
  fixtureGit(directory, "remote", "add", "origin", url);
  fixtureGit(directory, "commit", "--allow-empty", "-q", "-m", subject);
  const head = fixtureGit(directory, "rev-parse", "HEAD").trim();
  fixtureGit(directory, "update-ref", "refs/remotes/origin/main", head);
  return { dir: directory, head };
}

const WINDOW = () => ({ from: new Date(Date.now() - 14 * DAY_MS), to: new Date() });

const unnamedGit = (commandArguments: string[]) => fixtureGit(process.cwd(), ...commandArguments);

/** The fake code host in place for a project whose `main` is `liveHead` and whose every commit in `shas` it resolves to a11ign-ai-workers; none merged in this sandbox. */
function hostFor(liveHead: string, shas: string[]): void {
  const host = createFakeCodeHost();
  host.rowsWorld.tail.queue.mainSha = liveHead;
  host.rowsWorld.tail.classes.commitLogins = shas.map((sha) => ({ sha, login: "a11ign-ai-workers" }));
  substituteCodeHost(host);
}

/** Run `body` with the process working directory in `directory`, restored after. */
function inDirectory<T>(directory: string, body: WorkBody<T>): T {
  const before = process.cwd();
  process.chdir(directory);
  return runThenRestoreCwd(body, before);
}

/**
 * Runs `body` and then returns the process working directory to `directory`, whether `body` returns or throws.
 * @param body the work to run
 * @param directory the working directory to restore
 */
function runThenRestoreCwd<T>(body: WorkBody<T>, directory: string): T {
  try { return body(); } finally { process.chdir(directory); }
}

test("#3363 (1) BEHAVIOUR: the process is in the TOOL's repository and `gatherChanges` returns the PROJECT's changes", () => {
  const { tool, project } = repositories();
  hostFor(project.head, [project.head]);
  const changes = inDirectory(tool.dir, () => gatherChanges({ checkout: project.dir })(WINDOW()));
  assert.deepEqual(changes.map((c) => c.key), ["pr:22"], "the commit only the project has, and not the one only the tool has");
  assert.deepEqual(changes[0].actors, ["a11ign-ai-workers"]);
});

test("#3363 (1) CONTROL: the same process with git run WITHOUT a checkout reads the tool's repository, which is the defect", () => {
  const { tool, project } = repositories();
  hostFor(project.head, [project.head]);
  assert.notEqual(tool.head, project.head);
  assert.throws(() => inDirectory(tool.dir, () => gatherChanges({ git: unnamedGit })(WINDOW())), /not .*wrong checkout|wrong checkout/);
});

test("a checkout's `origin/main` and `origin` read as the stand-in answers them, and a checkout with no `origin` fails the read saying so", () => {
  const { project } = repositories();
  assert.equal(fixtureGit(project.dir, "rev-parse", "origin/main").trim(), project.head);
  assert.equal(fixtureGit(project.dir, "remote", "get-url", "origin").trim(), REPO_URL);
  fixtureGit(project.dir, "remote", "remove", "origin");
  assert.throws(() => fixtureGit(project.dir, "remote", "get-url", "origin"), /No such remote/);
});
