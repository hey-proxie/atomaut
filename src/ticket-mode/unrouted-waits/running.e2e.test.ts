// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- git runs only in a repository this file builds in a temporary directory; nothing reaches the network, `gh` or the real home
/** The module's own git over a real checkout install: held, not held, and another repository. `running.test.ts` holds every case. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { temporaryDirectory, temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { commitsHeld, fixRunning } from "./running.ts";

const work = temporaryDirectoryForFile("running-e2e-");
after(() => rmSync(work, { recursive: true, force: true }));
const run = (...commandArguments: string[]) => fixtureGit(work, ...commandArguments).trim();
/** Whether the pull request of `repository` is running in the version at `work`, asked about `commit`. */
const asked = (commit: string, repository = "agent-org") => fixRunning(`https://github.com/a11ign/${repository}/pull/1`, { key: "A11-1", commit }, { toolRoot: work });

test("real git: a merge in the install's history is running, one after it is not, and another repository's is elsewhere", async () => {
  run("init", "--quiet", "--initial-branch=main");
  run("remote", "add", "origin", "git@github-work:a11ign/agent-org.git");
  run("commit", "--quiet", "--allow-empty", "-m", "first");
  const first = run("rev-parse", "HEAD");
  run("commit", "--quiet", "--allow-empty", "-m", "second");
  const second = run("rev-parse", "HEAD");
  run("checkout", "--quiet", "--detach", first);
  assert.deepEqual([await asked(first), await asked(second), await asked("0".repeat(40)), await asked(first, "plugin")], ["running", "not-running", "not-running", "elsewhere"]);
});

/** A tool install whose mirror, a real bare clone, holds the commit `released` under the tag `v0.1.0`, and `unreleased` only after it; `root` is the folder of that version. */
function mirroredRelease() {
  const [source, tool] = [temporaryDirectory("running-source-"), temporaryDirectory("running-tool-")];
  fixtureGit(source, "init", "--quiet", "--initial-branch=main");
  const released = emptyCommit(source);
  fixtureGit(source, "tag", "v0.1.0");
  const unreleased = emptyCommit(source);
  fixtureGit(tool, "clone", "--quiet", "--bare", source, "repo.git");
  const root = join(tool, "versions", "v0.1.0");
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "package.json"), JSON.stringify({ version: "0.1.0" }));
  return { root, released, unreleased };
}

/**
 * The SHA of a new empty commit.
 * @param repository the repository it is made in
 */
function emptyCommit(repository: string): string {
  fixtureGit(repository, "commit", "--quiet", "--allow-empty", "-m", "a commit");
  return fixtureGit(repository, "rev-parse", "HEAD").trim();
}

test("HEY-355: real git: a release folder is read in the tool's mirror, which holds the merge under its tag and not the one after it", async () => {
  const { root, released, unreleased } = mirroredRelease();
  assert.notEqual(released, unreleased);
  assert.deepEqual(await commitsHeld([released, unreleased], { toolRoot: root }), { held: new Set([released]) });
});
