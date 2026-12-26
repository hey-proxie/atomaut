// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs `git` over a fixture repository and its bare remote; the pull requests are the fake code host's
/** THE CONTRACT that holds the recording of git to real git, and the command over a real repository, once. */
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fetchPushedBranches, aheadCount } from "../../worktree/stranded-branches.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { fakePull } from "../../plugins/fakes/pulls/code-host-pulls.ts";
import { RECORDED_AHEAD, recordedRun, resetHost, runCli, withFixtureRepository, world } from "./stranded-branches-fixture.ts";

beforeEach(resetHost);
afterEach(() => forgetActivation());

const gitIn = (cwd: string) => (command: string, arguments_: string[]) => execFileSync(command, arguments_, { cwd, env: sandboxGitEnvironment(), encoding: "utf8" });

test("CONTRACT: real git and the recording give this module the SAME answers", () => {
  withFixtureRepository(({ root }) => {
    const realRun = gitIn(root);
    assert.deepEqual(fetchPushedBranches({ run: recordedRun }).toSorted(compareCodeUnits),
      fetchPushedBranches({ run: realRun }).toSorted(compareCodeUnits),
      "the recorded for-each-ref output has drifted from what git prints -- every fake below is now stale");
    for (const branch of Object.keys(RECORDED_AHEAD)) {
      assert.equal(aheadCount(branch, { run: recordedRun }), aheadCount(branch, { run: realRun }),
        `the recorded ahead-count for ${branch} has drifted`);
    }
    fakePull(world(), 1, { headRefName: "agent/squash-merged", merged: true, mergedAt: "2026-09-09T10:00:00Z" });
    const cli = runCli(realRun);
    assert.equal(cli.status, 1, cli.stderr);
    assert.match(cli.stdout, /^CANDIDATE {2}agent\/no-pr-stranded {2}\+1 commit/m, "the command over a real repository names the one stranded branch");
  });
});
