// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- real git against a bare remote in a temporary directory, and a recording fake; nothing reaches GitHub
/**
 * HEY-262: a pull request whose `refs/pull/<n>/head` GitHub never made is reviewed from its branch, only while the branch is at the head the code host reported.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { INSIDE } from "../../review/review-trust.ts";
import { defaultGitAsync, prepareReviewCheckoutAsync } from "./reviewer-start-async.ts";
import { BRANCH, gitIn, remoteWithoutPullRef } from "./review-head.test.support.ts";

const SESSION = "reviewer-7";

/** The checkout of pull request 7 in the clone of `world`, expecting `head` on `branch`; its tree is under the world's own directory and nothing is linked. */
const checkout = (world: ReturnType<typeof remoteWithoutPullRef>, head: string, branch: string = BRANCH) => prepareReviewCheckoutAsync({ pr: 7, session: SESSION, trust: INSIDE, repoRoot: world.clone, root: join(world.dir, "reviews"), git: defaultGitAsync, link: () => null, expected: { head, branch } });

const treeOf = (world: ReturnType<typeof remoteWithoutPullRef>): string => join(world.dir, "reviews", SESSION);

const refusalOf = (answer: object): string => ("refusal" in answer ? String(answer.refusal) : "");

test("HEY-262: with no pull reference, the head is fetched from the branch and checked out, and the clone's origin branch does not move", async () => {
  const world = remoteWithoutPullRef();
  assert.deepEqual(await checkout(world, world.head), { path: treeOf(world), head: world.head });
  assert.equal(gitIn(treeOf(world), "rev-parse", "HEAD"), world.head);
  assert.equal(gitIn(world.clone, "rev-parse", `origin/${BRANCH}`), world.earlier);
});

test("HEY-262: a branch that has moved past the reported head is refused, naming both commits, and no tree is made", async () => {
  const world = remoteWithoutPullRef();
  const moved = world.push("three");
  const refusal = refusalOf(await checkout(world, world.head));
  assert.equal(refusal, `no review checkout for PR #7 at ${treeOf(world)} (fatal: couldn't find remote ref refs/pull/7/head; and its branch \`${BRANCH}\` is at ${moved.slice(0, 8)}, not the reported head ${world.head.slice(0, 8)})`);
  assert.equal(existsSync(treeOf(world)), false);
});

test("HEY-262: a tree that is there stays where it was when the branch has moved past the reported head", async () => {
  const world = remoteWithoutPullRef();
  await checkout(world, world.head);
  const next = world.push("three");
  world.push("four");
  assert.match(refusalOf(await checkout(world, next)), /not the reported head/);
  assert.equal(gitIn(treeOf(world), "rev-parse", "HEAD"), world.head);
});

test("HEY-262: when neither can be fetched the refusal holds git's error for each", async () => {
  const world = remoteWithoutPullRef();
  assert.equal(refusalOf(await checkout(world, world.head, "gone")),
    `no review checkout for PR #7 at ${treeOf(world)} (fatal: couldn't find remote ref refs/pull/7/head; and from its branch \`gone\`: fatal: couldn't find remote ref refs/heads/gone)`);
});

test("HEY-262: a branch name git would not take is not fetched, and the refusal is the pull reference's", async () => {
  const world = remoteWithoutPullRef();
  assert.equal(refusalOf(await checkout(world, world.head, "a:b")), `no review checkout for PR #7 at ${treeOf(world)} (fatal: couldn't find remote ref refs/pull/7/head)`);
});

test("HEY-262: when the pull reference can be fetched, the git calls are those made without `expected` and no branch is fetched", async () => {
  const callsFor = async (expected?: { head: string; branch: string }) => {
    const calls: string[][] = [];
    await prepareReviewCheckoutAsync({ pr: 7, session: SESSION, repoRoot: "/repo", root: "/reviews", link: () => null, exists: () => true, ...(expected === undefined ? {} : { expected }),
      git: async (_cmd, args) => { calls.push(args); return "abc12345\n"; } });
    return calls;
  };
  const calls = await callsFor({ head: "abc12345", branch: BRANCH });
  assert.deepEqual(calls, await callsFor());
  assert.equal(calls.some((args) => args.some((arg) => arg.includes("refs/heads/"))), false);
});
