// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- git is the in-memory stand-in (`review-git-memory.test.support.ts`, held to real git by its own e2e test) and a recording fake; nothing reaches GitHub
/**
 * HEY-262: a pull request whose `refs/pull/<n>/head` GitHub never made is reviewed from its branch, only while the branch is at the head the code host reported.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { INSIDE } from "../../review/review-trust.ts";
import { prepareReviewCheckoutAsync } from "./reviewer-start-async.ts";
import type { GitAsync } from "./reviewer-start-async.types.ts";
import { commitIn, memoryReview } from "./review-git-memory.test.support.ts";
import type { ExpectedHead } from "./review-head-fetch.types.ts";

const SESSION = "reviewer-7";
/** The pull request's branch in the origin. */
const BRANCH = "feat/review-me";

/** An origin holding `main` and {@link BRANCH} and no pull reference, and a clone that has the branch at `earlier`. The branch is at `head` since, so the clone does not hold that commit. `push` adds a commit to the branch. */
async function remoteWithoutPullRef() {
  const world = memoryReview();
  const { origin, inClone } = world;
  origin.branch(BRANCH, "main");
  const earlier = commitIn(origin, "one", ["one"]);
  await inClone(["fetch", "--quiet", "origin", `+refs/heads/${BRANCH}:refs/heads/seen`]);
  const pushCommit = (file: string): string => commitIn(origin, file, [file]);
  return { ...world, earlier, head: pushCommit("two"), pushCommit };
}

type Remote = Awaited<ReturnType<typeof remoteWithoutPullRef>>;

/** The checkout of pull request 7 in the clone of `world`, expecting `head` on `branch`; its tree is under the world's own directory and nothing is linked. */
const checkout = (world: Remote, head: string, branch: string = BRANCH) => prepareReviewCheckoutAsync({ pr: 7, session: SESSION, trust: INSIDE, repoRoot: world.clone.dir, root: join(world.dir, "reviews"), git: world.git, link: () => null, expected: { head, branch } });

const treeOf = (world: Remote): string => join(world.dir, "reviews", SESSION);

const refusalOf = (answer: object): string => ("refusal" in answer ? String(answer.refusal) : "");

test("HEY-262: with no pull reference, the head is fetched from the branch and checked out, and the clone's origin branch does not move", async () => {
  const world = await remoteWithoutPullRef();
  assert.deepEqual(await checkout(world, world.head), { path: treeOf(world), head: world.head });
  assert.equal(world.trees.get(treeOf(world)), world.head);
  assert.equal(world.clone.resolve(`refs/remotes/origin/${BRANCH}`), world.earlier);
});

test("HEY-262: a branch that has moved past the reported head is refused, naming both commits, and no tree is made", async () => {
  const world = await remoteWithoutPullRef();
  const moved = world.pushCommit("three");
  const refusal = refusalOf(await checkout(world, world.head));
  assert.equal(refusal, `no review checkout for PR #7 at ${treeOf(world)} (fatal: couldn't find remote ref refs/pull/7/head; and its branch \`${BRANCH}\` is at ${moved.slice(0, 8)}, not the reported head ${world.head.slice(0, 8)})`);
  assert.equal(existsSync(treeOf(world)), false);
});

test("HEY-262: a tree that is there stays where it was when the branch has moved past the reported head", async () => {
  const world = await remoteWithoutPullRef();
  await checkout(world, world.head);
  const next = world.pushCommit("three");
  world.pushCommit("four");
  assert.match(refusalOf(await checkout(world, next)), /not the reported head/);
  assert.equal(world.trees.get(treeOf(world)), world.head);
});

test("HEY-262: when neither can be fetched the refusal holds git's error for each", async () => {
  const world = await remoteWithoutPullRef();
  assert.equal(refusalOf(await checkout(world, world.head, "gone")),
    `no review checkout for PR #7 at ${treeOf(world)} (fatal: couldn't find remote ref refs/pull/7/head; and from its branch \`gone\`: fatal: couldn't find remote ref refs/heads/gone)`);
});

test("HEY-262: a branch name git would not take is not fetched, and the refusal is the pull reference's", async () => {
  const world = await remoteWithoutPullRef();
  assert.equal(refusalOf(await checkout(world, world.head, "a:b")), `no review checkout for PR #7 at ${treeOf(world)} (fatal: couldn't find remote ref refs/pull/7/head)`);
});

/** The git calls a checkout makes, with `expected` when given: the pull reference is tried first, and the branch is fetched only when it cannot be. */
const callsFor = async (expected?: ExpectedHead) => {
  const calls: string[][] = [];
  await prepareReviewCheckoutAsync({ pr: 7, session: SESSION, repoRoot: "/repo", root: "/reviews", link: () => null, exists: () => true, ...(expected === undefined ? {} : { expected }),
    git: async (_command, arguments_) => { calls.push(arguments_); return "abc12345\n"; } });
  return calls;
};

test("HEY-262: when the pull reference can be fetched, the git calls are those made without `expected` and no branch is fetched", async () => {
  const calls = await callsFor({ head: "abc12345", branch: BRANCH });
  assert.deepEqual(calls, await callsFor());
  assert.equal(calls.some((arguments_) => arguments_.some((argument) => argument.includes("refs/heads/"))), false);
});

test("HEY-262: a tree that is not at the fetched head after the checkout is refused, naming where it is", async () => {
  const world = await remoteWithoutPullRef();
  const stuck: GitAsync = async (command, arguments_) => (arguments_.includes("HEAD") ? `${world.earlier}\n` : world.git(command, arguments_));
  const answer = await checkout({ ...world, git: stuck }, world.head);
  assert.equal(refusalOf(answer), `no review checkout: ${treeOf(world)} is at ${world.earlier}, not PR #7's head ${world.head}`);
});
