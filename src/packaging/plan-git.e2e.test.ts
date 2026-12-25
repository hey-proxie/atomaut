// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- throwaway git repositories in temporary directories; nothing reaches `gh`
/**
 * THE CONTRACT of the planner's and the bench's stand-in git: one list of cases, run against `planGitCli` over a real repository and against `memoryPlanGit`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { copiedRepository } from "../lib/copied-repository-fixture.ts";
import { fixtureGit } from "../lib/git-fixture.ts";
import { MemoryRepository } from "../lib/memory-repository.test.support.ts";
import { temporaryDirectory } from "../lib/tmp-fixture.ts";
import { planGitCli, type BenchGit } from "../../scripts/plan-git.ts";
import { memoryPlanGit } from "./plan-git-memory.test.support.ts";

/**
 * `main` holds `base`, then a merge of `side` (which edits `a.ts`), then `tip`; `feature` leaves at `base` and commits `feature.ts`. The checkout is on `feature`, with `b.ts` edited, `gone.ts` deleted
 * and `loose.ts` untracked, none committed.
 */
type World = { root: string; git: BenchGit; base: string; side: string; merge: string; tip: string; feature: string };

const write = (root: string, path: string, text: string): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};

/** The acts a repository is built with, in either world. */
type Acts = { commit: (message: string) => string; branch: (name: string, from: string) => void; checkout: (name: string) => void; merge: (name: string) => string };

const real = copiedRepository("plan-git-contract-", (root) => {
  const git = (...args: string[]) => fixtureGit(root, ...args).trim();
  const sha = () => git("rev-parse", "HEAD");
  git("init", "-q", "-b", "main");
  return { root, ...build(root, {
    commit: (message) => (git("add", "-A"), git("commit", "-q", "-m", message), sha()),
    branch: (name, from) => void git("checkout", "-q", "-b", name, from),
    checkout: (name) => void git("checkout", "-q", name),
    merge: (name) => (git("merge", "-q", "--no-ff", "-m", `Merge ${name}`, name), sha()),
  }) };
});

function memory(): World {
  const root = temporaryDirectory("plan-git-memory-");
  const repository = new MemoryRepository(root);
  const built = build(root, {
    commit: (message) => repository.commit(message),
    branch: (name, from) => repository.branch(name, from),
    checkout: (name) => repository.checkout(name),
    merge: (name) => repository.merge(name),
  });
  return { root, ...built, git: memoryPlanGit(repository) };
}

function build(root: string, acts: Acts): Omit<World, "git" | "root"> {
  for (const [path, text] of [["a.ts", "a\n"], ["b.ts", "b\n"], ["gone.ts", "gone\n"]]) write(root, path, text);
  const base = acts.commit("base");
  acts.branch("side", "main");
  write(root, "a.ts", "a changed\n");
  const side = acts.commit("side");
  acts.checkout("main");
  const merge = acts.merge("side");
  write(root, "tip.ts", "tip\n");
  const tip = acts.commit("tip");
  acts.branch("feature", base);
  write(root, "feature.ts", "feature\n");
  const feature = acts.commit("feature");
  leaveUncommitted(root);
  return { base, side, merge, tip, feature };
}

function leaveUncommitted(root: string): void {
  write(root, "b.ts", "b changed\n");
  rmSync(join(root, "gone.ts"));
  write(root, "loose.ts", "loose\n");
}

const worlds: [string, () => World][] = [["git", () => ({ ...real(), git: planGitCli })], ["memory", memory]];

for (const [name, world] of worlds) {
  treeCases(name, world);
  historyCases(name, world);
}

function treeCases(name: string, world: () => World): void {
  test(`${name}: the listed files are the tracked ones, a deleted one among them, and the untracked`, () => {
    const { root, git } = world();
    assert.deepEqual(git.listedFiles(root).sort(), ["a.ts", "b.ts", "feature.ts", "gone.ts", "loose.ts"]);
  });
  test(`${name}: the changed names are the tracked paths that differ, committed or not, and not the untracked`, () => {
    const { root, git, base } = world();
    assert.deepEqual(git.changedNames(root, base).sort(), ["b.ts", "feature.ts", "gone.ts"]);
    assert.throws(() => git.changedNames(root, "no-such-ref"));
  });
  test(`${name}: the untracked files are those git does not track`, () => {
    const { root, git } = world();
    assert.deepEqual(git.untracked(root), ["loose.ts"]);
  });
  test(`${name}: a commit is asked which paths it holds and what one held`, () => {
    const { root, git, base } = world();
    assert.deepEqual(git.pathsAt(root, { rev: base, paths: ["a.ts", "feature.ts"] }), ["a.ts"]);
    assert.equal(git.textAt(root, base, "a.ts"), "a\n");
    assert.throws(() => git.textAt(root, base, "feature.ts"));
  });
}

function historyCases(name: string, world: () => World): void {
  test(`${name}: the merge base is named, and is null for what is no commit`, () => {
    const { root, git, base } = world();
    assert.equal(git.mergeBase(root, { head: "HEAD", other: "main" }), base);
    assert.equal(git.mergeBase(root, { head: "HEAD", other: "no-such-branch" }), null);
  });
  test(`${name}: a ref is a commit or it is not`, () => {
    const { root, git, merge, side, base } = world();
    assert.deepEqual([git.commitOf(root, "side"), git.commitOf(root, `${merge}^2`), git.commitOf(root, `${merge}^1`)], [side, side, base]);
    assert.deepEqual([git.isCommit(root, "main"), git.isCommit(root, "no-such-branch")], [true, false]);
    assert.throws(() => git.commitOf(root, "no-such-branch"));
  });
  test(`${name}: the first-parent line and its merges are newest first, and the merges since a commit oldest first`, () => assertHistory(world()));
  test(`${name}: a clone has the tree of the commit checked out in it, and the checkout it came from is left as it was`, () => assertClone(world()));
}

function assertHistory({ root, git, base, side, merge, tip }: World): void {
  assert.deepEqual(git.firstParentLine(root, "main"), [tip, merge, base]);
  assert.deepEqual(git.merges(root, { base: "main", count: 5, skip: 0 }), [merge]);
  assert.deepEqual(git.merges(root, { base: "main", count: 5, skip: 1 }), []);
  assert.deepEqual(git.mergesSince(root, { commit: side, base: "main" }), [merge]);
  assert.deepEqual(git.namesBetween(root, base, merge), ["a.ts"]);
}

function assertClone({ root, git, side, feature }: World): void {
  const clone = temporaryDirectory("plan-git-clone-");
  git.cloneInto(root, clone);
  git.checkoutDetached(clone, feature);
  git.checkoutDetached(clone, side);
  assert.equal(readFileSync(join(clone, "a.ts"), "utf8"), "a changed\n");
  assert.equal(existsSync(join(clone, "feature.ts")), false);
  assert.deepEqual(git.untracked(clone), []);
  assert.equal(readFileSync(join(root, "loose.ts"), "utf8"), "loose\n");
}
