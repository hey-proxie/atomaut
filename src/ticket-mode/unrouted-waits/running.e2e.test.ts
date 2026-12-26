// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- git runs only in a repository this file builds in a temporary directory; nothing reaches the network, `gh` or the real home
/** The module's own git over a real checkout install: held, not held, and another repository. `running.test.ts` holds every case. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { commitsHeld, fixRunning } from "./running.ts";
import { toolRelease } from "../after-merge/tool-release-fixture.ts";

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

test("HEY-355: real git: a release folder is read in the tool's mirror, which holds the merge under its tag and not the one after it", async () => {
  const { root, released, unreleased } = await toolRelease();
  assert.deepEqual(await commitsHeld([released, unreleased], { toolRoot: root }), { held: new Set([released]) });
});
