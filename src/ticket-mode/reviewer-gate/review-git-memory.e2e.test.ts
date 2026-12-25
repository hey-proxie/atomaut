// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- throwaway git repositories in temporary directories; nothing reaches GitHub
/**
 * THE CONTRACT of the review's stand-in git (`review-git-memory.test.support.ts`): one list of the calls a review makes, run against real git through `defaultGitAsync` and against the stand-in.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { copiedRepository } from "../../lib/copied-repository-fixture.ts";
import { fixtureGit } from "../../lib/git-fixture.ts";
import { sandboxGitEnv } from "../../lib/git-env.ts";
import { defaultGitAsync, type GitAsync } from "./reviewer-start-async.ts";
import { gitReason, REVIEW_GIT } from "./reviewer-start-steps.ts";
import { commitIn, memoryReview, moveIn } from "./review-git-memory.test.support.ts";

/** What a case asks of a world: the clone's git, the commits of the origin by name, and the origin's `main` moved back to its first commit. */
type World = { git: GitAsync; inClone: (args: string[]) => Promise<string>; root: string; commits: { base: string; main: string; merged: string; renamed: string }; rewindMain: () => void };

const sources = copiedRepository("review-git-contract-", (root) => {
  const origin = join(root, "origin");
  const clone = join(root, "clone");
  const git = (...args: string[]) => fixtureGit(origin, ...args);
  const commit = (file: string) => {
    writeFileSync(join(origin, file), `${file}\n`);
    git("add", "--", file);
    git("commit", "--quiet", "-m", file);
  };
  fixtureGit(root, "init", "--quiet", "--initial-branch=main", origin);
  commit("base.ts");
  fixtureGit(root, "clone", "--quiet", origin, clone);
  git("checkout", "--quiet", "-b", "feature");
  commit("a.ts");
  git("checkout", "--quiet", "main");
  commit("other.ts");
  git("checkout", "--quiet", "feature");
  git("merge", "--quiet", "--no-edit", "main");
  git("update-ref", "refs/pull/7/head", "HEAD");
  git("checkout", "--quiet", "-b", "renames", "main");
  git("mv", "base.ts", "moved.ts");
  git("commit", "--quiet", "-m", "move");
  git("update-ref", "refs/pull/8/head", "HEAD");
  const [base, main, merged, renamed] = git("rev-parse", "main~1", "main", "feature", "renames").trim().split("\n") as [string, string, string, string];
  return { origin, clone, commits: { base, main, merged, renamed } };
});

function realWorld(): World {
  const { origin, clone, commits } = sources();
  const rewindMain = () => void execFileSync("git", ["-C", origin, "update-ref", "refs/heads/main", commits.base], { env: sandboxGitEnv() });
  const inClone = async (args: string[]) => (await defaultGitAsync("git", ["-C", clone, ...args])).trim();
  return { git: defaultGitAsync, inClone, root: join(clone, ".."), commits, rewindMain };
}

function standInWorld(): World {
  const { origin, git, dir, inClone } = memoryReview();
  const base = origin.resolve("main");
  origin.branch("feature", "main");
  commitIn(origin, "a", ["a.ts"]);
  origin.checkout("main");
  const main = commitIn(origin, "other", ["other.ts"]);
  origin.checkout("feature");
  const merged = origin.merge("main");
  origin.refs.set("refs/pull/7/head", merged);
  origin.branch("renames", "main");
  const renamed = moveIn(origin, "base.ts", "moved.ts");
  origin.refs.set("refs/pull/8/head", renamed);
  return { git, inClone: async (args) => (await inClone(args)).trim(), root: dir, commits: { base, main, merged, renamed }, rewindMain: () => void origin.refs.set("main", base) };
}

const failed = (call: Promise<unknown>): Promise<boolean> => call.then(() => false, () => true);

/** What a case saw in its world, and what it must have seen there. */
type Seen = { seen: unknown; expected: unknown };

async function pullReference(world: World): Promise<Seen> {
  await world.inClone(REVIEW_GIT.fetch(7, "refs/review/pr-7"));
  const at = await world.inClone(REVIEW_GIT.head("refs/review/pr-7"));
  const missing = await refused(world.inClone(REVIEW_GIT.fetch(9, "refs/review/pr-9")));
  return { seen: [at, missing], expected: [world.commits.merged, "fatal: couldn't find remote ref refs/pull/9/head"] };
}

/** What git said when `call` failed. */
async function refused(call: Promise<unknown>): Promise<string> {
  try {
    await call;
    return "it did not fail";
  } catch (err) {
    return gitReason(err);
  }
}

async function branchByName(world: World): Promise<Seen> {
  await world.inClone(REVIEW_GIT.fetchBranch("main", "refs/review/pr-7-base"));
  const at = await world.inClone(REVIEW_GIT.head("refs/review/pr-7-base"));
  const tracked = await world.inClone(REVIEW_GIT.head("refs/remotes/origin/main"));
  const missing = await refused(world.inClone(REVIEW_GIT.fetchBranch("gone", "refs/review/pr-7-base")));
  return { seen: [at, tracked, missing], expected: [world.commits.main, world.commits.base, "fatal: couldn't find remote ref refs/heads/gone"] };
}

async function withoutRefmap(world: World): Promise<Seen> {
  await world.inClone(["fetch", "--quiet", "origin", "+refs/heads/main:refs/review/pr-7-base"]);
  return { seen: await world.inClone(REVIEW_GIT.head("refs/remotes/origin/main")), expected: world.commits.main };
}

async function rewoundBranch(world: World): Promise<Seen> {
  await world.inClone(REVIEW_GIT.fetchBranch("main", "refs/review/pr-7-base"));
  world.rewindMain();
  const unforced = await failed(world.inClone(["fetch", "--quiet", "--refmap=", "origin", "refs/heads/main:refs/review/pr-7-base"]));
  await world.inClone(REVIEW_GIT.fetchBranch("main", "refs/review/pr-7-base"));
  return { seen: [unforced, await world.inClone(REVIEW_GIT.head("refs/review/pr-7-base"))], expected: [true, world.commits.base] };
}

async function mergedMain(world: World): Promise<Seen> {
  await world.inClone(REVIEW_GIT.fetch(7, "refs/review/pr-7"));
  await world.inClone(REVIEW_GIT.fetchBranch("main", "refs/review/pr-7-base"));
  const mergeBase = await world.inClone(REVIEW_GIT.mergeBase("refs/review/pr-7-base", world.commits.merged));
  const files = await world.inClone(REVIEW_GIT.changedPaths(world.commits.main, world.commits.merged));
  return { seen: [mergeBase, files], expected: [world.commits.main, "a.ts\0"] };
}

async function renamed(world: World): Promise<Seen> {
  await world.inClone(REVIEW_GIT.fetch(8, "refs/review/pr-8"));
  return { seen: await world.inClone(REVIEW_GIT.changedPaths(world.commits.main, world.commits.renamed)), expected: "base.ts\0moved.ts\0" };
}

async function tree(world: World): Promise<Seen> {
  await world.inClone(REVIEW_GIT.fetch(7, "refs/review/pr-7"));
  const path = join(world.root, "tree");
  await world.inClone(REVIEW_GIT.add(path, world.commits.merged));
  const headOfTree = async () => (await world.git("git", ["-C", path, ...REVIEW_GIT.at()])).trim();
  const added = [existsSync(path), await headOfTree()];
  await world.git("git", ["-C", path, ...REVIEW_GIT.detach(world.commits.main)]);
  return { seen: [...added, await headOfTree()], expected: [true, world.commits.merged, world.commits.main] };
}

const CASES: [string, (world: World) => Promise<Seen>][] = [
  ["a pull reference is fetched into the private ref, and one that is not there is refused in git's words", pullReference],
  ["a branch fetched by name leaves the clone's origin branch where it was, and one that is not there is refused", branchByName],
  ["without --refmap= the fetch moves the clone's origin branch too", withoutRefmap],
  ["a branch that was rewound is fetched again over the private ref, which only a `+` refspec does", rewoundBranch],
  ["the merge base of a branch that merged main is main's tip, and only its own file is changed", mergedMain],
  ["a rename is listed on both sides", renamed],
  ["a tree is added at a head, re-pointed to another, and says which it is at", tree],
];

const WORLDS: [string, () => World][] = [["git", realWorld], ["memory", standInWorld]];

for (const [name, world] of WORLDS) {
  for (const [title, run] of CASES) {
    test(`${name}: ${title}`, async () => {
      const { seen, expected } = await run(world());
      assert.deepEqual(seen, expected);
    });
  }
}
