// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- throwaway git repositories in a temporary directory; nothing here reaches `gh`
/**
 * THE CONTRACT of `CloneGit`: one list of cases, run against the real adapter in real repositories and against the in-memory stand-in, so the stand-in cannot drift from git.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { copiedRepository } from "../lib/copied-repository-fixture.ts";
import { fixtureGit } from "../lib/git-fixture.ts";
import { buildHistory, type FixtureCommit } from "./clone-history-fixture.ts";
import { cloneGitCli } from "./clone-git-cli.ts";
import { memoryClone, type MemoryCloneState, type MemoryHistory } from "./clone-git-memory.ts";
import type { CloneGit } from "./clone-git.ts";

/** c0 - c1 - c2 - c4(merge of c2 and the side c3, itself on c1), with a lightweight tag on c1 and an annotated one on c2. */
const HISTORY: FixtureCommit[] = [{}, { tag: "lightweight" }, { tag: "annotated" }, { parents: [2] }, { parents: [3, 4] }];
const ABSENT = "f".repeat(40);

/** The clone under test, the same clone before any tag reached it, one with no `origin`, and one that can answer nothing. */
type World = { shas: string[]; clone: CloneGit; untagged: CloneGit; alone: CloneGit; broken: CloneGit };

const repositories = copiedRepository("clone-git-contract-", (root) => {
  const full = join(root, "full");
  const shas = buildHistory(full, HISTORY);
  const untagged = join(root, "untagged");
  fixtureGit(root, "clone", "-q", "--no-tags", full, untagged);
  return { shas, full, untagged, nowhere: join(root, "nowhere") };
});

function memoryWorld(shas: string[]): World {
  const commits = new Map(HISTORY.map(({ parents }, index) => [shas[index], (parents ?? (index === 0 ? [] : [index])).map((mark) => shas[mark - 1])]));
  const full = (): MemoryHistory => ({ commits: new Map(commits), tags: new Map([["v1", shas[1]], ["v2", shas[2]]]) });
  const state = (over: Partial<MemoryCloneState>): MemoryCloneState => ({ ...full(), fetches: [], ...over });
  return { shas, clone: memoryClone(state({})), untagged: memoryClone(state({ tags: new Map(), origin: full() })), alone: memoryClone(state({})), broken: memoryClone(state({ broken: true })) };
}

const CASES: [string, (world: World) => void][] = [
  ["a commit is held or not", ({ clone, shas }) => assert.deepEqual([clone.holds(shas[0]), clone.holds(ABSENT)], [true, false])],
  ["ancestry is yes, no, or a throw for a commit not held", ({ clone, shas }) => {
    assert.deepEqual([clone.isAncestor(shas[1], shas[2]), clone.isAncestor(shas[2], shas[2]), clone.isAncestor(shas[3], shas[2])], [true, true, false]);
    assert.throws(() => clone.isAncestor(ABSENT, shas[2]));
  }],
  ["the commits between two, oldest first, and none between a commit and itself", ({ clone, shas }) => {
    assert.deepEqual(clone.commitsBetween(shas[0], shas[2]), [shas[1], shas[2]]);
    assert.deepEqual(clone.commitsBetween(shas[2], shas[2]), []);
    assert.deepEqual(clone.commitsBetween(shas[2], shas[4]), [shas[3], shas[4]]);
    assert.throws(() => clone.commitsBetween(ABSENT, shas[2]));
  }],
  ["a commit's parents are none, one or two", ({ clone, shas }) => {
    assert.deepEqual([clone.parentsOf(shas[0]), clone.parentsOf(shas[3]), clone.parentsOf(shas[4])], [[], [shas[1]], [shas[2], shas[3]]]);
    assert.throws(() => clone.parentsOf(ABSENT));
  }],
  ["every tag names its commit, the annotated one peeled", ({ clone, shas }) => assert.deepEqual([...clone.tagCommits()], [["v1", shas[1]], ["v2", shas[2]]])],
  ["a fetch brings the origin's tags", ({ untagged, shas }) => {
    assert.deepEqual([...untagged.tagCommits()], []);
    untagged.fetchTags();
    assert.deepEqual([...untagged.tagCommits()], [["v1", shas[1]], ["v2", shas[2]]]);
  }],
  ["a fetch with no origin throws", ({ alone }) => assert.throws(() => alone.fetchTags())],
  ["a clone that cannot be asked throws on every question, never a no or an empty answer", ({ broken, shas }) => {
    for (const ask of [() => broken.holds(shas[0]), () => broken.isAncestor(shas[0], shas[1]), () => broken.commitsBetween(shas[0], shas[1]), () => broken.parentsOf(shas[0]), () => broken.tagCommits(), () => broken.fetchTags()]) {
      assert.throws(ask);
    }
  }],
];

/** A fresh copy of the repositories for each case, since a copy is removed after its test. */
function realWorld(): World {
  const { shas, full, untagged, nowhere } = repositories();
  return { shas, clone: cloneGitCli(full), untagged: cloneGitCli(untagged), alone: cloneGitCli(full), broken: cloneGitCli(nowhere) };
}

const worlds: [string, () => World][] = [["git", realWorld], ["memory", () => memoryWorld(repositories().shas)]];

for (const [name, world] of worlds) {
  for (const [what, assertCase] of CASES) test(`${name}: ${what}`, () => assertCase(world()));
}
