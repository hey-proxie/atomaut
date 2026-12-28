/**
 * THE CONTRACT of the comparison's stand-in git: one list of cases, run against `copyGitCli` over real repositories and against `memoryCopyGit`.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { MemoryRepository } from "../../lib/git/memory-repository.test.support.ts";
import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { World } from "./index.types.ts";
import type { WorldMaker } from "./tool-copy-git.e2e.types.ts";
import { copyGitCli } from "./tool-copy-git.ts";
import { memoryHistory } from "./tool-copy-history.test.support.ts";
import { real } from "./tool-copy-real.test.support.ts";

function memory(): World {
  const { tool, old, source, ahead, checkout, repositories, seams } = memoryHistory();
  const [behind, front, tagged] = [checkout("behind", old), checkout("front", ahead), checkout("tagged", "v0.304.1")];
  repositories.tags.add("older-than-front");
  present(repositories.at.get(front), "the repository record of the front checkout").refs.set("older-than-front", old);
  const stranger = join(tool, "..", "stranger");
  const elsewhere = new MemoryRepository(temporaryDirectory("tool-copy-stranger-"));
  elsewhere.commit("elsewhere");
  repositories.at.set(stranger, elsewhere);
  return { tool, git: seams.git, old, source, ahead, behind, front, tagged, plain: join(tool, "..", "plain"), stranger };
}

const worlds: [string, WorldMaker][] = [["git", () => ({ ...real(), git: copyGitCli })], ["memory", memory]];

for (const [name, world] of worlds) contractCases(name, world);

function contractCases(name: string, world: WorldMaker): void {
  test(`${name}: a checkout is named by its exact tag, or by none, and by its short sha`, () => {
    const { git, tagged, front, ahead, plain } = world();
    assert.deepEqual([git.exactTag(tagged), git.exactTag(front), git.exactTag(plain)], ["v0.304.1", null, null]);
    assert.deepEqual([git.shortHead(front), git.shortHead(plain)], [ahead.slice(0, 7), null]);
  });
  test(`${name}: a revision names a commit in the mirror, its first parent among them, or none`, () => {
    const { git, tool, source, front, ahead } = world();
    const mirror = join(tool, "repo.git");
    assert.equal(git.commitOf(mirror, "v0.304.1^{commit}^1"), source);
    assert.notEqual(git.commitOf(mirror, "v0.304.1^{commit}"), source);
    assert.equal(git.commitOf(mirror, "v9.9.9^{commit}"), null);
    assert.equal(git.commitOf(front, "HEAD"), ahead);
  });
  test(`${name}: a commit is before another, is not, or cannot be told where one is not held`, () => assertAncestry(world()));
}

function assertAncestry({ git, front, old, source, ahead, stranger, plain }: World): void {
  const asked = [[front, source, ahead], [front, source, source], [front, ahead, old], [front, source.slice(0, 7), ahead.slice(0, 7)], [stranger, source, "HEAD"], [plain, source, ahead]];
  const answers = asked.map(([repository, ancestor, commit]) => git.ancestry(repository, { ancestor, commit: commit === "HEAD" ? present(git.commitOf(repository, "HEAD"), "the head commit of the repository") : commit }));
  assert.deepEqual(answers, ["ancestor", "ancestor", "not-ancestor", "ancestor", "unknown", "unknown"]);
}
