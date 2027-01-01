/** HEY-642: when a base is stale for a draft, on a disposable repository and a bare `origin`. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { fixtureGit } from "../../../lib/git/git-fixture.ts";
import { BRIEF_PATH } from "../candidate.test.support.ts";
import { draftToPush } from "./publish-tree.test.support.ts";
import { originOf, refuseStale } from "./publish-tree.ts";

test("a base over 14 days old, one that is not on main and one whose brief changed there since are each refused", () => {
  const { source, origin, made, target } = draftToPush();
  assert.deepEqual(originOf(source), { url: origin, branch: "main" });
  refuseStale(made, target, Date.now());
  assert.throws(() => refuseStale(made, target, Date.now() + 15 * 86_400_000), /stale base, [0-9a-f]+ is over 14 days old: a patch is tried once/);
  fixtureGit(source, "rm", "--quiet", BRIEF_PATH);
  fixtureGit(source, "commit", "--quiet", "--message", "moved");
  const unpushed = fixtureGit(source, "rev-parse", "HEAD").trim();
  assert.throws(() => refuseStale({ ...made, clone: source, base: unpushed }, target, Date.now()), /is not on main/);
  fixtureGit(source, "push", "--quiet", "origin", "main");
  assert.throws(() => refuseStale(made, target, Date.now()), /stale base, .*work-brief\.ts has changed on main/);
});
