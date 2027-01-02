/**
 * HEY-706: the files of a conflict are listed in the clone a renamed repository's old local key names.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import { nextStepQueue, REPOSITORY, until, URL } from "../../fixtures/pool-base-merge-fixture.ts";
import { gitStandIn } from "../../pool/fixtures/git-stand-in.test.support.ts";
import type { Repository } from "../../pool/fixtures/git-stand-in.test.support.types.ts";
import { poolFixture } from "../../pool/pool-fixture.ts";
import { warmOrigins } from "../../reviewer-port/reviewer-port/clone-repositories.ts";
import type { Git } from "../../worktree-ready/index.types.ts";
import { KEY, NOW } from "../pool-base-merge-unheld-fixture.ts";

const HEAD = "a".repeat(40);
const MAIN = "b".repeat(40);
const CLONE: Repository = { head: MAIN, branch: "main", refs: { "origin/main": MAIN, [HEAD]: HEAD }, conflicts: ["a.txt"] };

test("HEY-706: a conflict of a repository cloned under another key is listed in that clone", async () => {
  const clones = { "old-name": temporaryDirectory("renamed-clone-") };
  await warmOrigins(clones, async () => ({ status: 0, stdout: `https://github.com/${REPOSITORY}.git\n` }));
  const host = createFakeCodeHost("worker-bot");
  host.seedPull(REPOSITORY, 7, { head: HEAD, feedback: { conflicting: true } });
  host.branchUpdates.answers.set(URL, { kind: "conflict" });
  const listedIn = new Set<string>();
  const listing = gitStandIn(() => CLONE);
  const git: Git = (cwd, arguments_) => { if (arguments_[0] === "merge-tree") listedIn.add(cwd); return listing(cwd, arguments_); };
  const fixture = poolFixture({ keys: [KEY], now: () => NOW, clones });
  fixture.store.set(nextStepQueue());
  const pool = fixture.restart({ codeHost: host, git });
  await pool.watchFeedback();
  await until(() => fixture.entry(KEY).feedback !== undefined, "the round is queued once the listing ends");
  await pool.keptWatchDone();
  await pool.startReadsSettled();
  assert.deepEqual([...listedIn], [clones["old-name"]]);
  assert.match(fixture.entry(KEY).feedback ?? "", /conflicted in a\.txt/);
});
