/** HEY-642: the git of a draft, on a disposable repository and a bare `origin`: what is committed and pushed, and a branch a crash left behind. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { fixtureGit } from "../../../lib/git/git-fixture.ts";
import { BRIEF_PATH } from "../candidate.test.support.ts";
import { draftToPush } from "./publish-tree.test.support.ts";
import { branchesOf, commitDraft, pushDraft } from "./publish-tree.ts";

test("a draft's commit is pushed once, as the checkout's author, and a branch with other content is refused", async () => {
  const { source, target, draft } = draftToPush();
  await commitDraft(draft, [{ path: ".changeset/x.md", text: "x\n" }]);
  pushDraft(draft);
  pushDraft(draft);
  assert.deepEqual(branchesOf(target, "improve/"), ["improve/a-b"]);
  fixtureGit(source, "fetch", "--quiet", "origin", "improve/a-b");
  assert.deepEqual(fixtureGit(source, "diff", "--name-only", "main", "FETCH_HEAD").trim().split("\n"), [".changeset/x.md", BRIEF_PATH]);
  assert.equal(fixtureGit(source, "log", "--format=%an", "-1", "FETCH_HEAD").trim(), "A Person");
  fixtureGit(source, "push", "--quiet", "--force", "origin", "main:refs/heads/improve/a-b");
  assert.throws(() => pushDraft(draft), /is there already with other content/);
  const onAnotherBase = fixtureGit(draft.made.clone, "commit-tree", "HEAD^{tree}", "-p", draft.made.candidate, "-m", "the same files on another base").trim();
  fixtureGit(draft.made.clone, "push", "--quiet", "--force", target.url, `${onAnotherBase}:refs/heads/improve/a-b`);
  assert.throws(() => pushDraft(draft), /is there already with other content/);
});
