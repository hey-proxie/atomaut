// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- git runs in a repository this file builds in a temporary directory; nothing reaches the network
/**
 * THE CONTRACT of the release tag's stand-in git: one list of cases, run against `tagGitCli` over a real repository and against `memoryTagGit`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { copiedRepository } from "../../lib/test-runs/copied-repository-fixture.ts";
import { tagGitCli } from "../../../scripts/ui-asset-program.ts";
import { gitHistory, memoryHistory, releaseOnTopOf, type History } from "./ui-asset-releases.test.support.ts";
import type { ContractWorld, WorldMaker } from "./ui-asset-git.e2e.types.ts";

const real = copiedRepository("ui-asset-contract-", (directory) => ({ dir: directory, ...build(gitHistory(directory)) }));

function memory(): ContractWorld {
  const repository = memoryHistory();
  return { dir: repository.dir, asked: repository.asked, ...build(repository) };
}

/**
 * In `repository`, a first commit, a merge, and a release on the merge with a lightweight, an annotated and a tag that is no version.
 * @param repository the history to build in
 */
function build(repository: History): Omit<ContractWorld, "dir" | "asked"> {
  const first = repository.commit("first");
  repository.tag("not-a-version", first);
  const merge = repository.commit("the merge");
  const release = releaseOnTopOf({ repo: repository, merge, tag: "v0.1.0", annotated: true });
  repository.tag("v0.1.1", release);
  repository.tag("also", release);
  return { first, merge, release };
}

const worlds: [string, WorldMaker][] = [["git", () => ({ ...real(), asked: tagGitCli })], ["memory", memory]];

for (const [name, world] of worlds) contractCases(name, world);

function contractCases(name: string, world: WorldMaker): void {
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
