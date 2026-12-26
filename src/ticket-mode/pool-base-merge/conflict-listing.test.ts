/**
 * module: what the board records of a conflict's base when the listing of its files cannot read it (A11-374). The git is the stand-in, so no program is started.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { gitStandIn } from "../pool/fixtures/git-stand-in.test.support.ts";
import type { Repository } from "../pool/fixtures/git-stand-in.test.support.types.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { wokenPassFinished } from "../pool-settle/pool-settled-fixture.ts";
import { logged, nextStepQueue, REPOSITORY, URL, until } from "../fixtures/pool-base-merge-fixture.ts";
import { KEY, NOW } from "./pool-base-merge-unheld-fixture.ts";
import type { Git } from "../worktree-ready/index.types.ts";

afterEach(wokenPassFinished);

const HEAD = "a".repeat(40);
const MAIN = "b".repeat(40);
const CLONE: Repository = { head: MAIN, branch: "main", refs: { "origin/main": MAIN, [HEAD]: HEAD }, conflicts: ["a.txt"] };

/** The pool over pull request #7, which the host cannot merge up to date, its files listed by `git`; watched until the round is queued. Returns the run and what the board said. */
async function listedWith(git: Git) {
  const host = createFakeCodeHost("worker-bot");
  host.seedPull(REPOSITORY, 7, { head: HEAD, feedback: { conflicting: true } });
  host.branchUpdates.answers.set(URL, { kind: "conflict" });
  const fixture = poolFixture({ keys: [KEY], now: () => NOW, clones: { "agent-org": "/repos/agent-org" } });
  fixture.store.set(nextStepQueue());
  const pool = fixture.restart({ codeHost: host, git });
  const said = await logged(async () => {
    await pool.watchFeedback();
    await until(() => fixture.entry(KEY).feedback !== undefined, "the round is queued once the listing ends");
    await pool.keptWatchDone();
    await pool.startReadsSettled();
  });
  return { entry: () => fixture.entry(KEY), said };
}

test("A11-374: a conflict whose base commit cannot be read is recorded with no base, so no commit is made up for it", async () => {
  const listing = gitStandIn(() => CLONE);
  const noBase: Git = (cwd, arguments_) => (arguments_[0] === "rev-parse" && arguments_[1] === "origin/main" ? gitStandIn()(cwd, arguments_) : listing(cwd, arguments_));
  const { entry } = await listedWith(noBase);
  assert.match(entry().feedback ?? "", /conflicted in a\.txt/, "the files are listed all the same");
  assert.deepEqual(entry().conflictBase, {}, "no base is recorded");
});

test("A11-286: a dry merge that fails for another reason than a conflict is not listed as one: it is said, and no base is recorded", async () => {
  const listing = gitStandIn(() => CLONE);
  const broken: Git = (cwd, arguments_) => (arguments_[0] === "merge-tree" ? gitStandIn()(cwd, arguments_) : listing(cwd, arguments_));
  const { entry, said } = await listedWith(broken);
  assert.match(said, /agent-org #7: the files its conflict touches could not be listed/);
  assert.equal((entry().feedback ?? "").includes("conflicted in"), false, "no file is named");
  assert.deepEqual(entry().conflictBase, {});
});
