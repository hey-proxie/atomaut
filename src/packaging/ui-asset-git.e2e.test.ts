// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- git runs in a repository this file builds in a temporary directory; nothing reaches the network
/**
 * THE CONTRACT of the release tag's stand-in git: one list of cases, run against `tagGitCli` over a real repository and against `memoryTagGit`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { copiedRepository } from "../lib/copied-repository-fixture.ts";
import { tagGitCli, type TagGit } from "../../scripts/ui-asset.ts";
import { gitHistory, memoryHistory, releaseOnTopOf, type History } from "./ui-asset-releases.test.support.ts";

type World = { dir: string; asked: TagGit; first: string; merge: string; release: string };

const real = copiedRepository("ui-asset-contract-", (dir) => ({ dir, ...build(gitHistory(dir)) }));

function memory(): World {
  const repo = memoryHistory();
  return { dir: repo.dir, asked: repo.asked, ...build(repo) };
}

/** In `repo`, a first commit, a merge, and a release on the merge with a lightweight, an annotated and a tag that is no version. */
function build(repo: History): Omit<World, "dir" | "asked"> {
  const first = repo.commit("first");
  repo.tag("not-a-version", first);
  const merge = repo.commit("the merge");
  const release = releaseOnTopOf({ repo, merge, tag: "v0.1.0", annotated: true });
  repo.tag("v0.1.1", release);
  repo.tag("also", release);
  return { first, merge, release };
}

const worlds: [string, () => World][] = [["git", () => ({ ...real(), asked: tagGitCli })], ["memory", memory]];

for (const [name, world] of worlds) contractCases(name, world);

function contractCases(name: string, world: () => World): void {
  test(`${name}: a sha names its commit, and one that is not held is an error`, () => {
    const { dir, asked, merge } = world();
    assert.equal(asked.commitOf(merge, dir), merge);
    assert.throws(() => asked.commitOf("0".repeat(40), dir));
  });
  test(`${name}: the tagged commits are those a tag starting with v names, once each, with their first parent`, () => {
    const { dir, asked, merge, release } = world();
    assert.deepEqual(asked.taggedCommits(dir), [{ commit: release, firstParent: merge }]);
  });
  test(`${name}: the tags of a commit are all that name it, sorted, annotated ones among them`, () => {
    const { dir, asked, release, merge } = world();
    assert.deepEqual(asked.tagsAt(release, dir), ["also", "v0.1.0", "v0.1.1"]);
    assert.deepEqual(asked.tagsAt(merge, dir), []);
  });
}
