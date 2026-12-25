// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- git is the in-memory stand-in (`review-git-memory.test.support.ts`), so no program runs; nothing reaches GitHub, herdr or a registry
/**
 * A11-375: THE REVIEWER'S CHANGED-FILE SET IS THE PULL REQUEST'S OWN, AS THE CODE HOST LISTS IT.
 *
 * The reviewer worked its changed files out itself, with `git diff origin/main...HEAD` in a clone whose `origin/main` was as old as its last fetch, and its sandbox cannot fetch. agent-org#1970 had merged a newer
 * `main`, and a11ign#5755 had branched from one (1 ahead, 0 behind): against the stale `origin/main` each diff held every file `main` had gained since, and the reviewer blocked both on other tickets' paths.
 *
 * `reviewDiffAsync` is run here in a clone whose `origin/main` is fetched at an old tip, after `main` moved on in the origin. The code host's own list is the files of `main...refs/pull/7/head` in the origin
 * itself, which is what GitHub shows for the pull request. Each case also shows the clone's own three-dot diff DOES carry `main`'s files, so the case really hits a stale base.
 * The stand-in is held to real git by `review-git-memory.e2e.test.ts`, and the branch names git takes by `review-diff-branch-names.e2e.test.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewDiffAsync } from "./reviewer-start-async.ts";
import { baseNameRefusal } from "./reviewer-start-steps.ts";
import { reviewBaseRef, reviewRef } from "./review-checkout.ts";
import { changedIn, commitIn, memoryReview, moveIn } from "./review-git-memory.test.support.ts";

const PR = 7;
const SESSION = `reviewer-${PR}`;
const PULL_REF = `refs/pull/${PR}/head`;

type World = ReturnType<typeof memoryReview>;

/** Puts the origin's pull reference at its `HEAD`, and fetches it into the clone, as the review checkout does (`REVIEW_GIT.fetch`). Uses the world's `origin`, `clone` and `git`. Answers the head. */
async function fetchHead({ origin, clone, git }: World): Promise<string> {
  origin.refs.set(PULL_REF, origin.resolve("HEAD"));
  await git("git", ["-C", clone.dir, "fetch", "--quiet", "origin", `+${PULL_REF}:${reviewRef(PR)}`]);
  return clone.resolve(reviewRef(PR));
}

/** What the code host, the repository `origin`, lists for the pull request: its files against the merge base with `main` as it has it, and that merge base. */
function codeHostList({ origin }: World): { files: string[]; mergeBase: string } {
  const mergeBase = origin.mergeBase("main", PULL_REF);
  return { files: changedIn(origin, mergeBase, PULL_REF), mergeBase };
}

/** The three-dot list of `head` against the `clone`'s stale `origin/main`: what the reviewer used to work out. */
const staleList = ({ clone }: World, head: string): string[] => changedIn(clone, clone.mergeBase("refs/remotes/origin/main", head), head);

const ask = ({ clone, git }: World, base: string, head: string) => reviewDiffAsync({ git, pr: PR, session: SESSION, base, head, repoRoot: clone.dir });

/** The diff of `head` against `main` in `world`, which must not be a refusal. */
async function diffOf(world: World, head: string) {
  const diff = await ask(world, "main", head);
  assert.ok(!("refusal" in diff), "refusal" in diff ? diff.refusal : "");
  return diff;
}

test("A11-375: a branch that merged a newer main (agent-org#1970) is reviewed on its own files, not the ones main brought in, as the code host lists them", async () => {
  const world = memoryReview();
  const { origin, clone } = world;
  origin.branch("feature", "main");
  commitIn(origin, "the ticket's change", ["a.ts"]);
  origin.checkout("main");
  commitIn(origin, "another ticket", ["other.ts", "queue.ts"]);
  origin.checkout("feature");
  origin.merge("main");
  const head = await fetchHead(world);
  assert.deepEqual(staleList(world, head), ["a.ts", "other.ts", "queue.ts"], "POSITIVE CONTROL: the clone's own origin/main...HEAD carries main's files, so this case hits the stale base");

  const diff = await diffOf(world, head);
  const host = codeHostList(world);
  assert.deepEqual(diff.files, ["a.ts"], "the files main brought in are not the pull request's own");
  assert.deepEqual(diff.files, host.files, "the set is the code host's own list");
  assert.equal(diff.mergeBase, host.mergeBase, "and its merge base is the code host's");
  assert.equal(diff.baseTip, origin.resolve("main"), "worked out against main as the code host has it now");
  assert.deepEqual([diff.base, diff.head], ["main", head]);
  assert.equal(clone.resolve(reviewBaseRef(PR)), diff.baseTip, "the base is fetched into the pull request's private base ref");
  assert.equal(clone.resolve(reviewRef(PR)), head, "and the head's private ref still holds the head");
  assert.deepEqual(staleList(world, head), ["a.ts", "other.ts", "queue.ts"], "and the clone's own origin/main is left as it was: nothing reads it");
});

test("A11-375: a branch 1 ahead and 0 behind a main newer than the clone's (a11ign#5755) is reviewed on that one commit's files", async () => {
  const world = memoryReview();
  const { origin } = world;
  commitIn(origin, "the workflows main gained", ["consumer-gate.yml", "README.md"]);
  origin.branch("release");
  commitIn(origin, "the acceptance sweep", ["sweep-1.md", "sweep-2.md"]);
  const head = await fetchHead(world);
  assert.deepEqual(staleList(world, head), ["README.md", "consumer-gate.yml", "sweep-1.md", "sweep-2.md"], "POSITIVE CONTROL: the stale base carries main's files");

  const diff = await diffOf(world, head);
  assert.deepEqual(diff.files, ["sweep-1.md", "sweep-2.md"]);
  assert.deepEqual(diff.files, codeHostList(world).files);
  assert.equal(diff.mergeBase, origin.resolve("main"), "0 behind: the merge base is main's tip");
});

test("A11-375: a rename is listed on both sides, as the code host's own set holds both paths", async () => {
  const world = memoryReview();
  world.origin.branch("renames", "main");
  moveIn(world.origin, "base.ts", "moved.ts");
  const diff = await diffOf(world, await fetchHead(world));
  assert.deepEqual(diff.files, ["base.ts", "moved.ts"]);
  assert.deepEqual(diff.files, codeHostList(world).files);
});

test("A11-375: no base name, a base the origin does not have, or one a refspec would read as more, is a refusal and never a list worked out against the clone's origin/main", async () => {
  const world = memoryReview();
  world.origin.branch("feature", "main");
  commitIn(world.origin, "change", ["a.ts"]);
  const head = await fetchHead(world);
  assert.deepEqual(await ask(world, "", head), { refusal: "no review diff for PR #7: the code host gave no base branch for it, so its own diff cannot be worked out" });
  const missing = await ask(world, "gone", head);
  assert.ok("refusal" in missing, "a base the origin does not have is refused");
  assert.match(missing.refusal, /^no review diff for PR #7 against gone \(/);
  for (const odd of ["main:refs/heads/x", "-main", "a..b", "main^"]) {
    assert.deepEqual(await ask(world, odd, head), { refusal: `no review diff for PR #7: its base \`${odd}\` is not a branch name this checkout fetches` }, odd);
    assert.notEqual(baseNameRefusal(PR, odd), null, odd);
  }
  assert.ok("files" in await ask(world, "main", head), "POSITIVE CONTROL: the same clone answers for a base it can fetch");
});

test("A11-375: a base the code host rewrote is fetched again over the private base ref", async () => {
  const world = memoryReview();
  const { origin, clone } = world;
  origin.branch("feature", "main");
  commitIn(origin, "change", ["a.ts"]);
  const head = await fetchHead(world);
  origin.checkout("main");
  commitIn(origin, "soon dropped", ["dropped.ts"]);
  await diffOf(world, head);
  origin.refs.set("main", origin.commits.get(origin.resolve("main"))!.parents[0]!);
  assert.equal((await diffOf(world, head)).baseTip, origin.resolve("main"));
  assert.equal(clone.resolve(reviewBaseRef(PR)), origin.resolve("main"));
});

test("A11-375: a branch behind main is diffed from where it left main, so what main gained since is not listed", async () => {
  const world = memoryReview();
  const { origin } = world;
  const base = origin.resolve("main");
  origin.branch("feature", "main");
  commitIn(origin, "change", ["a.ts"]);
  origin.checkout("main");
  commitIn(origin, "another ticket", ["other.ts"]);
  origin.checkout("feature");
  const diff = await diffOf(world, await fetchHead(world));
  assert.deepEqual([diff.mergeBase, diff.files], [base, ["a.ts"]]);
});
